import { create } from "zustand";
import { getT } from "../i18n";
import { drive, syncBridge } from "../lib/api";
import { baseOf, fingerprint, merge, removals, type Collections, type SyncBase, type SyncDoc } from "../lib/sync";
import type { Track } from "../lib/types";
import { getPosition, usePlayer } from "../player/player";
import { useDrive } from "./drive";
import { useLibrary } from "./library";
import { toast } from "./ui";

/**
 * Between phones, through the hidden app folder of Google Drive (FastMusike on Android, once Drive is connected):
 *
 * 1. Playlists and favorites stay in step (lib/sync.ts says how changes on both sides are joined). A sync runs a
 *    little after start, when the app comes back to the screen, every few minutes while it's open, and shortly
 *    after a change here. File: fastmusike-sync.json.
 * 2. "Continue listening": each phone writes what it's playing (queue, song, position) to its own file
 *    (fastmusike-now-<phone>.json) when a song starts or pauses, every minute while playing and when the app goes
 *    to the background. Opening the app on another phone offers to continue from there, if that phone played more
 *    recently than this one.
 *
 * Real-time remote control (play on one phone from the other) would need a server: Drive can't notify.
 */

const KEY = "musike:sync";
const BASE_KEY = "musike:sync-base";
const SYNC_FILE = "fastmusike-sync.json";
const NOW_PREFIX = "fastmusike-now-";
const EVERY = 5 * 60_000;
const AFTER_CHANGE = 15_000;
/** A song played elsewhere longer ago than this isn't offered any more. */
const OFFER_FOR = 3 * 24 * 3600_000;
/** The queue sent to the other phone: around the current song, at most this many. */
const QUEUE_BEFORE = 50;
const QUEUE_MAX = 300;

/** What another phone was playing. */
export interface NowPlaying {
  format: "fastmusike-now";
  version: 1;
  deviceId: string;
  device: string;
  /** When it was written (ms). */
  at: number;
  playing: boolean;
  queue: Track[];
  index: number;
  position: number;
}

interface Saved {
  playlists: boolean;
  handoff: boolean;
  lastSync: number | null;
  deviceId: string;
  /** When this phone last played something (ms): another phone's song older than that isn't offered. */
  lastPlayed: number;
  /** Offers already answered ("<deviceId>@<at>"), so they don't come back. */
  dismissed: string;
}

function newId(): string {
  try {
    return crypto.randomUUID().slice(0, 12);
  } catch {
    return Math.random().toString(36).slice(2, 14);
  }
}

function readSaved(): Saved {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Saved>;
    return {
      playlists: v.playlists !== false,
      handoff: v.handoff !== false,
      lastSync: typeof v.lastSync === "number" ? v.lastSync : null,
      deviceId: typeof v.deviceId === "string" && v.deviceId ? v.deviceId : newId(),
      lastPlayed: typeof v.lastPlayed === "number" ? v.lastPlayed : 0,
      dismissed: typeof v.dismissed === "string" ? v.dismissed : "",
    };
  } catch {
    return { playlists: true, handoff: true, lastSync: null, deviceId: newId(), lastPlayed: 0, dismissed: "" };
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

interface SyncState extends Saved {
  available: boolean;
  syncing: boolean;
  /** Another phone's song, offered to continue here. */
  offer: NowPlaying | null;
  setPlaylists: (on: boolean) => void;
  setHandoff: (on: boolean) => void;
  syncNow: (manual?: boolean) => Promise<void>;
  publish: (force?: boolean) => Promise<void>;
  lookForOffer: () => Promise<void>;
  acceptOffer: () => void;
  dismissOffer: () => void;
  /** Drive was disconnected: forget the base (another account may come next). */
  reset: () => void;
}

const ready = () => !!drive && !!syncBridge && useDrive.getState().connected;

let nowFileId: string | null = null;
let lastPublished = "";
let applying = false;

export const useSync = create<SyncState>((set, get) => {
  const save = () => {
    const { playlists, handoff, lastSync, deviceId, lastPlayed, dismissed } = get();
    try {
      localStorage.setItem(KEY, JSON.stringify({ playlists, handoff, lastSync, deviceId, lastPlayed, dismissed }));
    } catch {
      /* private mode */
    }
  };

  return {
    available: !!drive && !!syncBridge,
    ...readSaved(),
    syncing: false,
    offer: null,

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

    reset: () => {
      writeBase(null);
      nowFileId = null;
      lastPublished = "";
      set({ lastSync: null, offer: null });
      save();
    },

    syncNow: async (manual = false) => {
      if (!ready() || !get().playlists || get().syncing) return;
      set({ syncing: true });
      try {
        await drive!.connect(false);
        const before = await syncBridge!.read();
        const [file] = await drive!.files(SYNC_FILE);
        let remote: Collections | null = null;
        if (file) {
          const doc = JSON.parse(await drive!.download(file.id)) as Partial<SyncDoc>;
          if (doc?.format === "fastmusike-sync" && Array.isArray(doc.playlists) && Array.isArray(doc.favorites)) {
            remote = { favorites: doc.favorites, playlists: doc.playlists };
          }
        }
        const merged = merge(readBase(), before, remote);

        // Something changed here while Drive answered: start over a little later rather than lose it.
        if (fingerprint(await syncBridge!.read()) !== fingerprint(before)) {
          setTimeout(() => void get().syncNow(), AFTER_CHANGE);
          return;
        }
        if (fingerprint(merged) !== fingerprint(before)) {
          // Taking songs or playlists away from this phone: a backup of how it was, first.
          if (removals(before, merged) > 0) await useDrive.getState().backupNow(true);
          applying = true;
          try {
            await syncBridge!.replace(merged.favorites, merged.playlists);
            await useLibrary.getState().load();
          } finally {
            applying = false;
          }
        }
        if (!remote || fingerprint(merged) !== fingerprint(remote)) {
          const doc: SyncDoc = { format: "fastmusike-sync", version: 1, at: Date.now(), by: get().deviceId, ...merged };
          const json = JSON.stringify(doc);
          if (file) await drive!.update(file.id, json);
          else await drive!.upload(SYNC_FILE, json);
        }
        writeBase(baseOf(merged));
        set({ lastSync: Date.now() });
        save();
        if (manual) toast(getT().sync.done);
      } catch {
        if (manual) toast(getT().sync.failed, "error");
      } finally {
        set({ syncing: false });
      }
    },

    publish: async (force = false) => {
      if (!ready() || !get().handoff) return;
      const p = usePlayer.getState();
      const current = p.queue[p.index];
      if (!current) return;
      const playing = p.status === "playing" || p.status === "loading";
      const position = Math.floor(getPosition());
      // Same song, same state, position within a minute of the last write: nothing new to say.
      const key = `${current.id}|${playing}|${Math.floor(position / 60)}`;
      if (!force && key === lastPublished) return;
      lastPublished = key;
      if (playing) {
        set({ lastPlayed: Date.now() });
        save();
      }
      const start = Math.max(0, p.index - QUEUE_BEFORE);
      const doc: NowPlaying = {
        format: "fastmusike-now",
        version: 1,
        deviceId: get().deviceId,
        device: await syncBridge!.deviceName(),
        at: Date.now(),
        playing,
        queue: p.queue.slice(start, start + QUEUE_MAX),
        index: p.index - start,
        position,
      };
      try {
        await drive!.connect(false);
        const json = JSON.stringify(doc);
        if (!nowFileId) nowFileId = (await drive!.files(`${NOW_PREFIX}${get().deviceId}`))[0]?.id ?? null;
        if (nowFileId) await drive!.update(nowFileId, json).catch(async () => {
          nowFileId = (await drive!.upload(`${NOW_PREFIX}${get().deviceId}.json`, json)).id;
        });
        else nowFileId = (await drive!.upload(`${NOW_PREFIX}${get().deviceId}.json`, json)).id;
      } catch {
        lastPublished = ""; // try again next time
      }
    },

    lookForOffer: async () => {
      if (!ready() || !get().handoff) return;
      try {
        await drive!.connect(false);
        const mine = `${NOW_PREFIX}${get().deviceId}.json`;
        const others = (await drive!.files(NOW_PREFIX)).filter((f) => f.name !== mine);
        const newest = others[0];
        if (!newest || Date.now() - Date.parse(newest.modifiedTime) > OFFER_FOR) return;
        const doc = JSON.parse(await drive!.download(newest.id)) as Partial<NowPlaying>;
        if (doc?.format !== "fastmusike-now" || !Array.isArray(doc.queue) || typeof doc.at !== "number") return;
        const song = doc.queue[doc.index ?? 0];
        if (!song) return;
        const { lastPlayed, dismissed } = get();
        // Played here since: this phone is the one to continue from, not the other.
        if (doc.at <= lastPlayed || dismissed === `${doc.deviceId}@${doc.at}`) return;
        // Already the same song here, at about the same spot.
        const p = usePlayer.getState();
        if (p.queue[p.index]?.id === song.id && Math.abs(getPosition() - (doc.position ?? 0)) < 30) return;
        set({ offer: doc as NowPlaying });
      } catch {
        /* offline, or Drive busy: next time */
      }
    },

    acceptOffer: () => {
      const offer = get().offer;
      if (!offer) return;
      usePlayer.getState().playFrom(offer.queue, offer.index, offer.position);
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

/** Starts syncing and "continue listening"; returns the cleanup. Does nothing where Drive isn't available. */
export function startSync(): () => void {
  if (!drive || !syncBridge) return () => {};
  const s = () => useSync.getState();
  let changeTimer: ReturnType<typeof setTimeout> | undefined;
  let publishTimer: ReturnType<typeof setTimeout> | undefined;

  const onShow = () => {
    void s().syncNow();
    void s().lookForOffer();
  };
  const first = setTimeout(onShow, 5000);
  const periodic = setInterval(() => {
    if (document.visibilityState === "visible") void s().syncNow();
  }, EVERY);
  // While playing, a fresh position every minute (the key in publish() skips writes when nothing moved).
  const ticking = setInterval(() => {
    if (usePlayer.getState().status === "playing") void s().publish();
  }, 60_000);

  const onVisibility = () => {
    if (document.visibilityState === "visible") onShow();
    else void s().publish(true);
  };
  document.addEventListener("visibilitychange", onVisibility);

  // A change to playlists or favorites made here: sync shortly after (not for changes the sync itself made).
  const offLibrary = useLibrary.subscribe((lib, prev) => {
    if (applying || lib.status !== "ready" || prev.status !== "ready") return;
    if (lib.favorites === prev.favorites && lib.playlists === prev.playlists) return;
    clearTimeout(changeTimer);
    changeTimer = setTimeout(() => void s().syncNow(), AFTER_CHANGE);
  });

  // Another song, or play/pause: tell the other phones a few seconds later (skipping through songs writes once).
  const offPlayer = usePlayer.subscribe((p, prev) => {
    const song = p.queue[p.index]?.id;
    if (song === prev.queue[prev.index]?.id && p.status === prev.status) return;
    if (p.status === "playing" && s().offer) s().dismissOffer(); // playing here: this phone takes over
    clearTimeout(publishTimer);
    publishTimer = setTimeout(() => void s().publish(true), 4000);
  });

  // Drive connected or disconnected.
  const offDrive = useDrive.subscribe((d, prev) => {
    if (d.connected === prev.connected) return;
    if (d.connected) onShow();
    else s().reset();
  });

  return () => {
    clearTimeout(first);
    clearInterval(periodic);
    clearInterval(ticking);
    clearTimeout(changeTimer);
    clearTimeout(publishTimer);
    document.removeEventListener("visibilitychange", onVisibility);
    offLibrary();
    offPlayer();
    offDrive();
  };
}
