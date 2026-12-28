import { create } from "zustand";
import { getT } from "../i18n";
import { syncBridge } from "../lib/api";
import type { Cloud, DeviceDoc, DeviceInfo, Invite, Member } from "../lib/cloud";
import { baseOf, fingerprint, merge, removals, type SyncBase } from "../lib/sync";
import type { Track } from "../lib/types";
import { getPosition, isMirroring, usePlayer } from "../player/player";
import { doneCommands, isControlled, remoteStateOf } from "../player/remote";
import type { PlaySource } from "../player/source";
import { useDrive } from "./drive";
import { useLibrary } from "./library";
import { toast } from "./ui";

/**
 * Devices in one "library", linked through Firebase (lib/cloud.ts; FastMusike on Android, iPhone and Windows):
 *
 * 1. Playlists and favorites stay in step (lib/sync.ts says how changes on both sides are joined). Firebase tells
 *    every device the moment another one changes something, so a sync runs right then, and a few seconds after a
 *    change here.
 * 2. "Continue listening": each device writes what it's playing (queue, song, position) when a song starts or
 *    pauses, every minute while playing and when the app goes to the background. Opening the app on another device
 *    offers to continue from there, if that device played more recently than this one.
 *
 * Devices join with a code: "Add a device" on one shows it, the other types it, the first accepts. No account.
 * Firebase is only loaded on a device that is in a library (or is joining one).
 */

const KEY = "musike:sync";
const BASE_KEY = "musike:sync-base";
const CLOUD_KEY = "musike:cloud";
const WRITES_KEY = "musike:cloud-writes";
const AFTER_CHANGE = 4000;
/** A song played elsewhere longer ago than this isn't offered any more. */
const OFFER_FOR = 3 * 24 * 3600_000;
/** The queue sent to the other devices: around the current song, at most this many. */
const QUEUE_BEFORE = 30;
const QUEUE_MAX = 200;
/**
 * Safety net against a bug writing in a loop: at most this many writes a day from this device (normal use is a few
 * hundred). The free Firebase quota is 20,000 a day for the whole project.
 */
const MAX_WRITES_PER_DAY = 1500;
/** "Last seen" in the device list: refreshed at most this often. */
const SEEN_EVERY = 15 * 60_000;

/** What another device was playing (the "continue" card). */
export interface NowPlaying {
  deviceId: string;
  device: string;
  /** When it was written (ms). */
  at: number;
  playing: boolean;
  queue: Track[];
  source: PlaySource | null;
  index: number;
  position: number;
}

export type JoinState = "asking" | "waiting" | "notFound" | "expired" | "refused" | "failed";

interface Saved {
  playlists: boolean;
  handoff: boolean;
  lastSync: number | null;
  /** When this device last played something (ms): another device's song older than that isn't offered. */
  lastPlayed: number;
  /** Offers already answered ("<deviceId>@<at>"), so they don't come back. */
  dismissed: string;
}

interface CloudSaved {
  lib: string;
  /** The version of the shared playlists this device last saw or wrote. */
  rev: number;
}

function readSaved(): Saved {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Saved>;
    return {
      playlists: v.playlists !== false,
      handoff: v.handoff !== false,
      lastSync: typeof v.lastSync === "number" ? v.lastSync : null,
      lastPlayed: typeof v.lastPlayed === "number" ? v.lastPlayed : 0,
      dismissed: typeof v.dismissed === "string" ? v.dismissed : "",
    };
  } catch {
    return { playlists: true, handoff: true, lastSync: null, lastPlayed: 0, dismissed: "" };
  }
}

function readCloud(): CloudSaved | null {
  try {
    const v = JSON.parse(localStorage.getItem(CLOUD_KEY) ?? "null") as CloudSaved | null;
    return v && typeof v.lib === "string" ? { lib: v.lib, rev: Number(v.rev) || 0 } : null;
  } catch {
    return null;
  }
}

function writeCloud(v: CloudSaved | null) {
  try {
    if (v) localStorage.setItem(CLOUD_KEY, JSON.stringify(v));
    else localStorage.removeItem(CLOUD_KEY);
  } catch {
    /* private mode */
  }
}

function readBase(): SyncBase | null {
  try {
    const v = JSON.parse(localStorage.getItem(BASE_KEY) ?? "null") as SyncBase | null;
    return v && Array.isArray(v.favorites) && Array.isArray(v.playlists) ? v : null;
  } catch {
    return null;
  }
}

function writeBase(base: SyncBase | null) {
  try {
    if (base) localStorage.setItem(BASE_KEY, JSON.stringify(base));
    else localStorage.removeItem(BASE_KEY);
  } catch {
    /* storage full: the next sync joins without deleting */
  }
}

/** The connection to Firebase, once there is one (for stores/control.ts). */
export const getCloud = () => cloud;

/** Counts `n` writes against today's limit; false (and nothing counted) when it would go over. */
export function countWrites(n: number): boolean {
  const day = new Date().toISOString().slice(0, 10);
  let v = { day, n: 0 };
  try {
    const saved = JSON.parse(localStorage.getItem(WRITES_KEY) ?? "null") as typeof v | null;
    if (saved?.day === day) v = saved;
  } catch {
    /* start over */
  }
  if (v.n + n > MAX_WRITES_PER_DAY) return false;
  v.n += n;
  try {
    localStorage.setItem(WRITES_KEY, JSON.stringify(v));
  } catch {
    /* private mode */
  }
  return true;
}

const loadCloud = () => import("../lib/cloud");

let info: DeviceInfo | null = null;
export async function myInfo(): Promise<DeviceInfo> {
  if (info) return info;
  const name = await syncBridge!.deviceName().catch(() => "");
  info = { name: name || syncBridge!.platform, platform: syncBridge!.platform };
  return info;
}

interface SyncState extends Saved {
  /** This build can link devices (FastMusike apps; not the plain web version). */
  available: boolean;
  /** off: not in a library; starting: connecting; ready; removed: taken out of the library on another device. */
  status: "off" | "starting" | "ready" | "removed";
  lib: string | null;
  /** This device's id in the library. */
  me: string | null;
  members: Member[];
  /** What each device last reported (filled while the device list is open). */
  devices: DeviceDoc[];
  syncing: boolean;
  /** Today's safety limit of writes was reached on this device: syncing stops until tomorrow. */
  limited: boolean;
  /** The code this device is showing ("Add a device"). */
  invite: Invite | null;
  /** This device asking to join with a code. */
  joining: { code: string; state: JoinState } | null;
  /** Another device's song, offered to continue here. */
  offer: NowPlaying | null;

  createLibrary: () => Promise<void>;
  join: (code: string) => Promise<void>;
  cancelJoin: () => void;
  startInvite: () => Promise<void>;
  closeInvite: () => void;
  acceptJoiner: (uid: string) => Promise<void>;
  refuseJoiner: (uid: string) => Promise<void>;
  removeDevice: (uid: string) => Promise<void>;
  leave: () => Promise<void>;
  /** Keeps `devices` current while the device list is on screen; returns the stop. */
  watchDevices: () => () => void;
  /** Back in the library this device was already in (app start, back online). */
  resume: (lib: string) => void;

  setPlaylists: (on: boolean) => void;
  setHandoff: (on: boolean) => void;
  syncNow: (manual?: boolean) => Promise<void>;
  publish: (force?: boolean) => Promise<void>;
  lookForOffer: () => Promise<void>;
  acceptOffer: () => void;
  dismissOffer: () => void;
}

let cloud: Cloud | null = null;
/** Listeners of the library (members, shared playlists) and of the invite or join in progress. */
let stopLibrary: (() => void) | null = null;
let stopInvite: (() => void) | null = null;
let stopJoin: (() => void) | null = null;
let inviteTimer: ReturnType<typeof setTimeout> | undefined;
let syncTimer: ReturnType<typeof setTimeout> | undefined;
let lastPublished = "";
/** The queue last sent, and from which song on. */
let lastQueue: { queue: Track[]; start: number } | null = null;
let lastSeen = 0;
let conflicts = 0;
/** A sync was asked for while one was running: run once more after it. */
let again = false;
let applying = false;

export const useSync = create<SyncState>((set, get) => {
  const save = () => {
    const { playlists, handoff, lastSync, lastPlayed, dismissed } = get();
    try {
      localStorage.setItem(KEY, JSON.stringify({ playlists, handoff, lastSync, lastPlayed, dismissed }));
    } catch {
      /* private mode */
    }
  };

  const later = (ms = AFTER_CHANGE) => {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => void get().syncNow(), ms);
  };

  /** Starts following the library: members (and being removed) and changes to the shared playlists. */
  const follow = (lib: string) => {
    stopLibrary?.();
    const c = cloud!;
    const offMembers = c.watchMembers(lib, (members) => {
      if (!members || !members.some((m) => m.uid === c.uid)) {
        // Removed on another device (or this device lost its identity): stop, keep the playlists here.
        unfollow();
        writeCloud(null);
        writeBase(null);
        set({ status: "removed", lib: null, members: [], devices: [] });
        toast(getT().devices.removedHere, "error");
        return;
      }
      set({ members, status: "ready" });
    });
    const offSync = c.watchSync(lib, (rev, by) => {
      if (rev !== readCloud()?.rev && by !== c.uid) later(800);
    });
    stopLibrary = () => {
      offMembers();
      offSync();
    };
  };

  const unfollow = () => {
    stopLibrary?.();
    stopLibrary = null;
    get().closeInvite();
  };

  const seen = async (force = false) => {
    const lib = get().lib;
    if (!cloud || !lib || (!force && Date.now() - lastSeen < SEEN_EVERY) || !countWrites(1)) return;
    lastSeen = Date.now();
    await cloud.writeDevice(lib, await myInfo()).catch(() => {});
  };

  /** This device is now in `lib`: remember it and start (the first sync joins both sides, deleting nothing). */
  const enter = (lib: string) => {
    writeCloud({ lib, rev: 0 });
    writeBase(null);
    lastQueue = null; // another library doesn't have the queue yet
    set({ lib, me: cloud!.uid, status: "ready", joining: null });
    follow(lib);
    void seen(true);
    void get().syncNow();
  };

  return {
    available: !!syncBridge,
    ...readSaved(),
    status: readCloud() ? "starting" : "off",
    lib: readCloud()?.lib ?? null,
    me: null,
    members: [],
    devices: [],
    syncing: false,
    limited: false,
    invite: null,
    joining: null,
    offer: null,

    createLibrary: async () => {
      if (!syncBridge || get().lib) return;
      set({ status: "starting" });
      try {
        cloud = await (await loadCloud()).openCloud();
        const lib = await cloud.createLibrary(await myInfo());
        enter(lib);
        toast(getT().devices.created);
      } catch {
        set({ status: "off" });
        toast(getT().devices.offline, "error");
      }
    },

    join: async (raw) => {
      if (!syncBridge || get().lib) return;
      const { cleanCode, CloudError } = await loadCloud();
      const code = cleanCode(raw);
      if (code.length !== 6) return set({ joining: { code, state: "notFound" } });
      set({ joining: { code, state: "asking" } });
      try {
        cloud = await (await loadCloud()).openCloud();
        const invite = await cloud.requestJoin(code, await myInfo());
        set({ joining: { code, state: "waiting" } });
        const c = cloud;
        const finish = async () => {
          if (get().joining?.code !== code) return;
          stopJoin?.();
          stopJoin = null;
          try {
            await c.joined(invite.lib);
            enter(invite.lib);
            toast(getT().devices.joined);
          } catch {
            set({ joining: { code, state: "expired" } });
          }
        };
        stopJoin?.();
        const timer = setTimeout(() => void finish(), Math.max(0, invite.exp - Date.now()) + 2000);
        const off = c.watchInvite(code, (i) => {
          if (get().joining?.code !== code) return;
          if (i?.refused.includes(c.uid)) {
            stopJoin?.();
            stopJoin = null;
            set({ joining: { code, state: "refused" } });
          } else if (!i || i.accepted.includes(c.uid)) {
            // Accepted, or the code was closed: either way, being in the library is what counts.
            void finish();
          }
        });
        stopJoin = () => {
          clearTimeout(timer);
          off();
        };
      } catch (e) {
        const kind = e instanceof CloudError ? e.kind : "failed";
        set({ joining: { code, state: kind === "notFound" || kind === "expired" ? kind : "failed" } });
      }
    },

    cancelJoin: () => {
      stopJoin?.();
      stopJoin = null;
      set({ joining: null });
    },

    startInvite: async () => {
      const lib = get().lib;
      if (!cloud || !lib || get().invite) return;
      try {
        const code = await cloud.createInvite(lib);
        const { INVITE_MINUTES } = await loadCloud();
        set({ invite: { code, lib, exp: Date.now() + INVITE_MINUTES * 60_000, joiners: [], accepted: [], refused: [] } });
        stopInvite = cloud.watchInvite(code, (invite) => {
          if (invite && get().invite?.code === code) set({ invite });
        });
        clearTimeout(inviteTimer);
        inviteTimer = setTimeout(() => get().closeInvite(), INVITE_MINUTES * 60_000);
      } catch {
        toast(getT().devices.offline, "error");
      }
    },

    closeInvite: () => {
      const code = get().invite?.code;
      stopInvite?.();
      stopInvite = null;
      clearTimeout(inviteTimer);
      if (code && cloud) void cloud.dropInvite(code);
      set({ invite: null });
    },

    acceptJoiner: async (uid) => {
      const invite = get().invite;
      const joiner = invite?.joiners.find((j) => j.uid === uid);
      if (!cloud || !invite || !joiner) return;
      await cloud.accept(invite, joiner).catch(() => toast(getT().devices.offline, "error"));
    },

    refuseJoiner: async (uid) => {
      const invite = get().invite;
      if (!cloud || !invite) return;
      await cloud.refuse(invite, uid).catch(() => {});
    },

    removeDevice: async (uid) => {
      const lib = get().lib;
      if (!cloud || !lib || uid === cloud.uid) return;
      await cloud.removeMember(lib, uid).catch(() => toast(getT().devices.offline, "error"));
    },

    leave: async () => {
      const lib = get().lib;
      unfollow();
      if (cloud && lib) await cloud.leave(lib).catch(() => {});
      writeCloud(null);
      writeBase(null);
      set({ status: "off", lib: null, members: [], devices: [], offer: null });
    },

    resume: (lib) => {
      if (!cloud) return;
      set({ lib, me: cloud.uid, status: "ready" });
      follow(lib);
      void seen();
      void get().lookForOffer();
      void get().syncNow();
    },

    watchDevices: () => {
      const lib = get().lib;
      if (!cloud || !lib) return () => {};
      return cloud.watchDevices(lib, (devices) => set({ devices }));
    },

    setPlaylists: (playlists) => {
      set({ playlists });
      save();
      if (playlists) void get().syncNow();
    },

    setHandoff: (handoff) => {
      set({ handoff, offer: handoff ? get().offer : null });
      save();
      if (handoff) void get().publish(true);
    },

    syncNow: async (manual = false) => {
      const saved = readCloud();
      if (!syncBridge || !cloud || !saved || get().status !== "ready" || !get().playlists) return;
      if (get().syncing) {
        again = true;
        return;
      }
      again = false;
      set({ syncing: true });
      try {
        const before = await syncBridge.read();
        // Nothing changed here since the last sync, nor in the library: one read instead of the whole library.
        const base = readBase();
        if (!manual && base && saved.rev && fingerprint(before) === fingerprint(base) && (await cloud.readRev(saved.lib)) === saved.rev) {
          set({ lastSync: Date.now() });
          save();
          return;
        }
        const remote = await cloud.readSync(saved.lib);
        const merged = merge(base, before, remote?.data ?? null);

        // Something changed here while Firebase answered: start over a little later rather than lose it.
        if (fingerprint(await syncBridge.read()) !== fingerprint(before)) {
          later();
          return;
        }
        if (fingerprint(merged) !== fingerprint(before)) {
          // Taking songs or playlists away from this device: a Drive backup of how it was, first (if Drive is on).
          if (removals(before, merged) > 0) await useDrive.getState().backupNow(true);
          applying = true;
          try {
            await syncBridge.replace(merged.favorites, merged.playlists);
            await useLibrary.getState().load();
          } finally {
            applying = false;
          }
        }
        let rev = remote?.rev ?? 0;
        if (!remote || fingerprint(merged) !== fingerprint(remote.data)) {
          const parts = Math.ceil(JSON.stringify(merged).length / 300_000) + 1;
          if (!countWrites(parts * 2)) {
            set({ limited: true });
            if (manual) toast(getT().devices.limited, "error");
            return;
          }
          try {
            rev = await cloud.writeSync(saved.lib, rev, merged);
          } catch (e) {
            // Another device wrote at the same moment: join with its version, a moment later.
            if ((e as { kind?: string }).kind === "conflict" && conflicts++ < 3) later(1500);
            else if (manual) toast(getT().sync.failed, "error");
            return;
          }
        }
        conflicts = 0;
        writeCloud({ lib: saved.lib, rev });
        writeBase(baseOf(merged));
        set({ lastSync: Date.now(), limited: false });
        save();
        if (manual) toast(getT().sync.done);
      } catch {
        if (manual) toast(getT().sync.failed, "error");
      } finally {
        set({ syncing: false });
        if (again) later(500);
      }
    },

    publish: async (force = false) => {
      const lib = get().lib;
      if (!cloud || !lib || get().status !== "ready") return;
      // Controlling another device: the player shows that one's music, and that one reports it.
      if (isMirroring()) return;
      const { handoff } = get();
      const controlled = isControlled();
      if (!handoff && !controlled) return;
      const p = usePlayer.getState();
      const current = p.queue[p.index];
      if (!current && !controlled) return;
      const playing = p.status === "playing" || p.status === "loading";
      const position = Math.floor(getPosition());
      // Same song, same state, position within a minute of the last write: nothing new to say.
      const key = `${current?.id}|${playing}|${Math.floor(position / 60)}`;
      if (!force && key === lastPublished) return;
      if (!countWrites(1)) return set({ limited: true });
      lastPublished = key;
      if (playing) {
        set({ lastPlayed: Date.now() });
        save();
      }
      const start = Math.max(0, p.index - QUEUE_BEFORE);
      const queue = p.queue.slice(start, start + QUEUE_MAX);
      const now = {
        at: Date.now(),
        playing,
        index: p.index - start,
        position,
        source: p.source,
        start,
        state: remoteStateOf(p),
        did: doneCommands(),
        hidden: !handoff,
      };
      const sameQueue = lastQueue?.queue === p.queue && lastQueue.start === start;
      try {
        // The queue (the big part) only when it changed; otherwise just where in it.
        await cloud.writeDevice(lib, await myInfo(), sameQueue ? now : { ...now, queue });
        lastQueue = { queue: p.queue, start };
        lastSeen = Date.now();
      } catch {
        lastPublished = ""; // try again next time
        lastQueue = null;
      }
    },

    lookForOffer: async () => {
      const lib = get().lib;
      if (!cloud || !lib || get().status !== "ready" || !get().handoff || isMirroring()) return;
      try {
        const devices = await cloud.readDevices(lib);
        const others = devices
          .filter((d) => d.uid !== cloud!.uid && d.now && !d.now.hidden && Array.isArray(d.now.queue) && d.now.queue.length)
          .sort((a, b) => b.now!.at - a.now!.at);
        const newest = others[0];
        if (!newest?.now || Date.now() - newest.now.at > OFFER_FOR) return;
        const n = newest.now;
        const song = n.queue[n.index] as Track | undefined;
        if (!song) return;
        const { lastPlayed, dismissed } = get();
        // Played here since: this device is the one to continue from, not the other.
        if (n.at <= lastPlayed || dismissed === `${newest.uid}@${n.at}`) return;
        // Started controlling that (or another) device while Firebase answered.
        if (isMirroring()) return;
        // Already the same song here, at about the same spot.
        const p = usePlayer.getState();
        if (p.queue[p.index]?.id === song.id && Math.abs(getPosition() - n.position) < 30) return;
        set({
          offer: {
            deviceId: newest.uid,
            device: newest.name,
            at: n.at,
            playing: n.playing,
            queue: n.queue as Track[],
            source: (n.source as PlaySource | null | undefined) ?? null,
            index: n.index,
            position: n.position,
          },
        });
      } catch {
        /* offline: next time */
      }
    },

    acceptOffer: () => {
      const offer = get().offer;
      if (!offer) return;
      usePlayer.getState().playFrom(offer.queue, offer.index, offer.position, offer.source);
      set({ offer: null, dismissed: `${offer.deviceId}@${offer.at}` });
      save();
    },

    dismissOffer: () => {
      const offer = get().offer;
      set({ offer: null, dismissed: offer ? `${offer.deviceId}@${offer.at}` : get().dismissed });
      save();
    },
  };
});

/** Starts syncing and "continue listening"; returns the cleanup. Does nothing where devices can't be linked. */
export function startSync(): () => void {
  if (!syncBridge) return () => {};
  const s = () => useSync.getState();
  let changeTimer: ReturnType<typeof setTimeout> | undefined;
  let publishTimer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  // A device already in a library: connect a few seconds after start (not on the way of the first screen).
  const first = setTimeout(async () => {
    const saved = readCloud();
    if (!saved || stopped) return;
    try {
      cloud = await (await loadCloud()).openCloud();
      if (!stopped) s().resume(saved.lib);
    } catch {
      // Offline: try again when the app comes back to the screen.
      useSync.setState({ status: "starting" });
    }
  }, 4000);

  // While playing, a fresh position every minute (the key in publish() skips writes when nothing moved).
  const ticking = setInterval(() => {
    if (usePlayer.getState().status === "playing") void s().publish();
  }, 60_000);

  const onVisibility = () => {
    if (document.visibilityState === "visible") {
      if (s().status === "starting" && readCloud() && !cloud) {
        void (async () => {
          try {
            cloud = await (await loadCloud()).openCloud();
            s().resume(readCloud()!.lib);
          } catch {
            /* still offline */
          }
        })();
      }
      void s().lookForOffer();
      void s().syncNow();
    } else void s().publish(true);
  };
  document.addEventListener("visibilitychange", onVisibility);

  // A change to playlists or favorites made here: sync shortly after (not for changes the sync itself made).
  const offLibrary = useLibrary.subscribe((lib, prev) => {
    if (applying || lib.status !== "ready" || prev.status !== "ready") return;
    if (lib.favorites === prev.favorites && lib.playlists === prev.playlists) return;
    clearTimeout(changeTimer);
    changeTimer = setTimeout(() => void s().syncNow(), AFTER_CHANGE);
  });

  // Another song, or play/pause: tell the other devices a few seconds later (skipping through songs writes once).
  const offPlayer = usePlayer.subscribe((p, prev) => {
    if (isMirroring()) return; // that's another device's music (stores/control.ts)
    const song = p.queue[p.index]?.id;
    if (song === prev.queue[prev.index]?.id && p.status === prev.status) return;
    if (p.status === "playing" && s().offer) s().dismissOffer(); // playing here: this device takes over
    clearTimeout(publishTimer);
    publishTimer = setTimeout(() => void s().publish(true), 4000);
  });

  return () => {
    stopped = true;
    clearTimeout(first);
    clearInterval(ticking);
    clearTimeout(changeTimer);
    clearTimeout(publishTimer);
    document.removeEventListener("visibilitychange", onVisibility);
    offLibrary();
    offPlayer();
  };
}
