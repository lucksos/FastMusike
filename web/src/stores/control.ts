import { create } from "zustand";
import { getT } from "../i18n";
import type { DeviceDoc, IncomingCommand, NowDoc } from "../lib/cloud";
import type { Track } from "../lib/types";
import {
  enterMirror,
  getPosition,
  leaveMirror,
  pauseHere,
  updateMirror,
  usePlayer,
  useProgress,
  type PlayerActions,
  type Repeat,
} from "../player/player";
import { extendControl, fitTracks, isControlled, locate, markDone, type RemoteCommand } from "../player/remote";
import type { PlaySource } from "../player/source";
import { countWrites, getCloud, myInfo, useSync } from "./sync";
import { toast } from "./ui";

/**
 * Remote control (FastMusike): any device of a library plays, pauses, picks songs and sets the volume of another one.
 *
 * In control: the player store turns into a mirror of the other device's player (player.ts, enterMirror), so every
 * screen shows and commands that one without knowing. Each action is a command in Firebase and is shown here at once;
 * the other device answers with its state, which then replaces the guess. No answer in time: control ends.
 *
 * Controlled: follows the commands sent to this device while its app is running. It has to be: Android and Windows
 * keep it running while music plays; an iPhone puts it to sleep when it leaves the screen.
 */

const KEY = "musike:control";
/** How long to wait for the other device's answer. */
const ANSWER_WITHIN = 12_000;
/** The device in control says it's still there (the other one then keeps reporting every change at once). */
const KEEP_ALIVE = 4 * 60_000;
/** A command older than this doesn't run: the device was asleep, and nobody expects the music to start now. */
const TOO_OLD = 2 * 60_000;
/** While the volume slider moves, one command at most this often. */
const VOLUME_EVERY = 350;

export interface Target {
  uid: string;
  name: string;
}

interface ControlState {
  /** The device this one is controlling. */
  target: Target | null;
  /** Asked and waiting for the first answer. */
  connecting: Target | null;
  /** The other devices may control this one. */
  allowed: boolean;
  /** The "Control another device" dialog. */
  open: boolean;
  setOpen: (open: boolean) => void;
  setAllowed: (on: boolean) => void;
  /** Takes control of a device; with `transfer`, the music here goes on there. */
  connect: (target: Target, transfer?: boolean) => void;
  /** Stops controlling. The other device goes on as it is. */
  release: () => void;
  /** Brings the other device's music here (it pauses there) and stops controlling. */
  bringHere: () => void;
}

function readAllowed(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

let stopWatching: (() => void) | null = null;
/** The last command sent and not answered yet: until then, what arrives is from before it. */
let awaiting: string | null = null;
let answerTimer: ReturnType<typeof setTimeout> | undefined;
let volumeTimer: ReturnType<typeof setTimeout> | undefined;
/** Commands go out one by one, so they arrive in the order they were given. */
let sending: Promise<void> = Promise.resolve();
/** Where the mirrored queue starts in the other device's whole queue. */
let start = 0;
/** The position last heard of (seconds) and when; it moves on by itself while playing. */
let heard = { position: 0, at: 0 };

export const useControl = create<ControlState>((set, get) => ({
  target: null,
  connecting: null,
  allowed: readAllowed(),
  open: false,

  setOpen: (open) => set({ open }),

  setAllowed: (allowed) => {
    set({ allowed });
    try {
      localStorage.setItem(KEY, allowed ? "on" : "off");
    } catch {
      /* private mode */
    }
    announce();
  },

  connect: (target, transfer = false) => {
    const lib = useSync.getState().lib;
    const cloud = getCloud();
    if (!cloud || !lib) return;
    get().release();
    const p = usePlayer.getState();
    let first: RemoteCommand = { cmd: "hello" };
    if (transfer && p.queue.length) {
      const { tracks, start: index } = fitTracks(p.queue, p.index);
      first = { cmd: "from", tracks, index, position: Math.floor(getPosition()), source: p.source };
    }
    set({ connecting: target });
    stopWatching = cloud.watchDevice(lib, target.uid, (d) => hear(target, d));
    send(first, target);
  },

  release: () => {
    stopWatching?.();
    stopWatching = null;
    awaiting = null;
    clearTimeout(answerTimer);
    clearTimeout(volumeTimer);
    volumeTimer = undefined;
    if (get().target) leaveMirror();
    set({ target: null, connecting: null });
  },

  bringHere: () => {
    const { queue, index, source } = usePlayer.getState();
    const position = getPosition();
    if (!get().target || !queue.length) return;
    send({ cmd: "pause" });
    get().release();
    usePlayer.getState().playFrom(queue, index, position, source);
  },
}));

// In control.

function send(command: RemoteCommand, to = useControl.getState().target) {
  const lib = useSync.getState().lib;
  const cloud = getCloud();
  if (!cloud || !lib || !to) return;
  if (!countWrites(1)) {
    toast(getT().devices.limited, "error");
    if (useControl.getState().connecting) useControl.getState().release();
    return;
  }
  const id = cloud.newCommandId();
  awaiting = id;
  clearTimeout(answerTimer);
  answerTimer = setTimeout(() => lost(id, to), ANSWER_WITHIN);
  sending = sending.then(async () => {
    try {
      await cloud.sendCommand(lib, to.uid, id, (await myInfo()).name, command);
      // Too late (control ended meanwhile, not by choice): take it back, if it wasn't carried out yet.
      if (gaveUp === id) void cloud.dropCommand(lib, to.uid, id);
    } catch {
      if (awaiting !== id) return;
      useControl.getState().release();
      toast(getT().devices.offline, "error");
    }
  });
}

/** The command given up on for lack of an answer. */
let gaveUp = "";
function lost(id: string, to: Target) {
  if (awaiting !== id) return;
  gaveUp = id;
  const lib = useSync.getState().lib;
  if (lib) void getCloud()?.dropCommand(lib, to.uid, id);
  useControl.getState().release();
  toast(getT().control.noAnswer(to.name), "error");
}

/** The other device's state arrived. */
function hear(target: Target, device: DeviceDoc | null) {
  const s = useControl.getState();
  if ((s.target ?? s.connecting)?.uid !== target.uid) return;
  if (!device) {
    s.release();
    toast(getT().control.noAnswer(target.name), "error");
    return;
  }
  const now = device.now;
  if (!now?.state) return;
  if (awaiting) {
    if (!now.did?.includes(awaiting)) return;
    awaiting = null;
    clearTimeout(answerTimer);
  }
  // The volume is being changed right now: the answer to that brings everything.
  if (volumeTimer) return;
  if (!s.target) {
    // First answer. The other devices also learn that the music here stopped.
    pauseHere();
    void useSync.getState().publish(true);
    enterMirror(remoteActions, () => {
      useControl.getState().release();
      toast(getT().control.backHere);
    });
    useControl.setState({ target, connecting: null, open: false });
  }
  show(now);
}

function show(now: NowDoc) {
  const queue = (Array.isArray(now.queue) ? now.queue : []) as Track[];
  const shown = usePlayer.getState().queue;
  // The same songs: keep the list, so the screens don't draw it again.
  const same = queue.length === shown.length && queue.every((t, i) => t.id === shown[i]!.id);
  start = now.start ?? 0;
  heard = { position: now.position, at: Date.now() };
  updateMirror(
    { ...now.state!, queue: same ? shown : queue, index: now.index, source: (now.source as PlaySource | null | undefined) ?? null },
    now.position,
  );
}

const player = () => usePlayer.getState();
/** Shows the result right away; the other device's answer confirms it (or not). */
const guess = (state: Parameters<typeof updateMirror>[0], position?: number) => {
  if (position !== undefined) heard = { position, at: Date.now() };
  updateMirror(state, position);
};
const busy = () => player().status === "playing" || player().status === "loading";
const goTo = (index: number) => {
  const track = player().queue[index];
  if (track) guess({ index, status: "loading", statusText: null, duration: track.duration }, 0);
};

const remoteActions: PlayerActions = {
  playList: (tracks, first = 0, source = null) => {
    if (!tracks.length) return;
    const list = fitTracks(tracks, Math.min(Math.max(0, first), tracks.length - 1));
    guess({ status: "loading", statusText: null });
    send({ cmd: "list", ...list, source });
  },
  playFrom: (tracks, index, position, source = null) => {
    if (!tracks.length) return;
    const list = fitTracks(tracks, Math.min(Math.max(0, index), tracks.length - 1));
    guess({ status: "loading", statusText: null });
    send({ cmd: "from", tracks: list.tracks, index: list.start, position, source });
  },
  playTrack: (track) => {
    guess({ status: "loading", statusText: null });
    send({ cmd: "track", track });
  },
  playNext: (track) => {
    send({ cmd: "after", track });
    toast(getT().player.playsNext(track.title));
  },
  addToQueue: (track) => {
    send({ cmd: "add", track });
    toast(getT().player.addedToQueue(track.title));
  },
  removeAt: (i) => {
    const track = player().queue[i];
    if (track) send({ cmd: "remove", i: i + start, id: track.id });
  },
  jumpTo: (i) => {
    const track = player().queue[i];
    if (!track) return;
    goTo(i);
    send({ cmd: "jump", i: i + start, id: track.id });
  },
  clearUpcoming: () => send({ cmd: "clear" }),
  startRadio: async (track) => {
    toast(getT().player.startingRadio(track.title));
    send({ cmd: "radio", track });
  },
  toggle: () => {
    if (!player().queue.length) return;
    const pause = busy();
    guess({ status: pause ? "paused" : "playing", statusText: null }, getPosition());
    send({ cmd: pause ? "pause" : "play" });
  },
  next: () => {
    goTo(player().index + 1);
    send({ cmd: "next" });
  },
  prev: () => {
    if (getPosition() > 3 || player().index === 0) guess({}, 0);
    else goTo(player().index - 1);
    send({ cmd: "prev" });
  },
  seek: (seconds) => {
    const to = Math.max(0, Math.min(seconds, player().duration || seconds));
    guess({}, to);
    send({ cmd: "seek", to });
  },
  setVolume: (v) => {
    const volume = Math.max(0, Math.min(1, v));
    guess({ volume, muted: volume === 0 });
    volumeTimer ??= setTimeout(() => {
      volumeTimer = undefined;
      send({ cmd: "volume", value: player().volume });
    }, VOLUME_EVERY);
  },
  toggleMute: () => {
    const muted = !player().muted;
    guess({ muted });
    send({ cmd: "muted", on: muted });
  },
  toggleShuffle: () => {
    const on = !player().shuffle;
    guess({ shuffle: on });
    send({ cmd: "shuffle", on });
  },
  cycleRepeat: () => {
    const order: Repeat[] = ["off", "all", "one"];
    const mode = order[(order.indexOf(player().repeat) + 1) % order.length]!;
    guess({ repeat: mode });
    send({ cmd: "repeat", mode });
  },
  setAutoRadio: (on) => {
    guess({ autoRadio: on });
    send({ cmd: "autoRadio", on });
  },
  // Video belongs to the screen it plays on.
  setPreferVideo: () => {},
  setQuality: () => {},
};

// Controlled.

function carryOut(c: RemoteCommand) {
  const p = player();
  switch (c.cmd) {
    case "hello":
      return;
    case "play":
      return busy() ? undefined : p.toggle();
    case "pause":
      return busy() ? p.toggle() : undefined;
    case "next":
      return p.next();
    case "prev":
      return p.prev();
    case "clear":
      return p.clearUpcoming();
    case "seek":
      return p.seek(c.to);
    case "volume":
      return p.setVolume(c.value);
    case "muted":
      return p.muted === c.on ? undefined : p.toggleMute();
    case "shuffle":
      return p.shuffle === c.on ? undefined : p.toggleShuffle();
    case "autoRadio":
      return p.setAutoRadio(c.on);
    case "repeat":
      // One step at a time, as its button does.
      for (let i = 0; i < 3 && player().repeat !== c.mode; i++) player().cycleRepeat();
      return;
    case "jump":
    case "remove": {
      const i = locate(p.queue, c.i, c.id);
      if (i < 0) return;
      return c.cmd === "jump" ? p.jumpTo(i) : p.removeAt(i);
    }
    case "list":
      return p.playList(c.tracks, c.start, c.source);
    case "from":
      return p.playFrom(c.tracks, c.index, c.position, c.source);
    case "track":
      return p.playTrack(c.track);
    case "after":
      return p.playNext(c.track);
    case "add":
      return p.addToQueue(c.track);
    case "radio":
      return void p.startRadio(c.track);
    default:
      return; // from a newer version
  }
}

const taken = new Set<string>();

function receive(lib: string, c: IncomingCommand) {
  const cloud = getCloud();
  if (!cloud || taken.has(c.id)) return;
  taken.add(c.id);
  void cloud.dropCommand(lib, cloud.uid, c.id);
  if (Date.now() - c.at > TOO_OLD) return;
  // Asked to play while controlling another device (maybe that very one): this device is itself again.
  const control = useControl.getState();
  if (control.target || control.connecting) control.release();
  if (extendControl()) toast(getT().control.controlledBy(c.name));
  try {
    carryOut(c.command);
  } finally {
    markDone(c.id);
    void useSync.getState().publish(true);
  }
}

/** Tells the library whether this device can be controlled (and by that, that its version knows how). */
let announce = () => {};

/** Starts both sides; returns the cleanup. Does nothing until this device is in a library. */
export function startControl(): () => void {
  let stopCommands: (() => void) | null = null;
  let following = "";
  let reportTimer: ReturnType<typeof setTimeout> | undefined;

  const follow = () => {
    const { status, lib } = useSync.getState();
    const cloud = getCloud();
    const { allowed } = useControl.getState();
    const want = status === "ready" && lib && cloud ? `${lib}|${allowed}` : "";
    if (want === following) return;
    following = want;
    stopCommands?.();
    stopCommands = null;
    if (!want) return useControl.getState().release();
    if (allowed) stopCommands = cloud!.watchCommands(lib!, (c) => receive(lib!, c));
    // Written only when it changes: remembered per library.
    try {
      if (localStorage.getItem(`${KEY}-told`) === want) return;
    } catch {
      /* private mode: tell again */
    }
    if (!countWrites(1)) return;
    cloud!
      .setControllable(lib!, allowed)
      .then(() => localStorage.setItem(`${KEY}-told`, want))
      .catch(() => {});
  };
  announce = follow;
  follow();
  const offSync = useSync.subscribe(follow);

  // Being controlled: every change goes to the device in control at once (a few together count as one).
  const report = () => {
    if (!isControlled() || useControl.getState().target) return;
    clearTimeout(reportTimer);
    reportTimer = setTimeout(() => void useSync.getState().publish(true), 250);
  };
  const offPlayer = usePlayer.subscribe((p, prev) => {
    const changed =
      p.queue !== prev.queue || p.index !== prev.index || p.status !== prev.status || p.statusText !== prev.statusText ||
      p.volume !== prev.volume || p.muted !== prev.muted || p.shuffle !== prev.shuffle || p.repeat !== prev.repeat ||
      p.autoRadio !== prev.autoRadio || Math.abs(p.duration - prev.duration) >= 1;
    if (changed) report();
  });
  const offProgress = useProgress.subscribe((p, prev) => {
    const step = p.position - prev.position;
    if (step < -2 || step > 5) report(); // moved by hand, there
  });

  // In control: the other device's clock, moved on here between its reports.
  const ticking = setInterval(() => {
    if (!useControl.getState().target || document.hidden || player().status !== "playing") return;
    const position = heard.position + (Date.now() - heard.at) / 1000;
    updateMirror({}, Math.min(position, player().duration || position));
  }, 500);
  const alive = setInterval(() => {
    if (useControl.getState().target && !document.hidden) send({ cmd: "hello" });
  }, KEEP_ALIVE);
  const onVisibility = () => {
    if (!useControl.getState().target) return;
    // Off the screen, the answers may not get here: don't take that for silence. Back on it, ask again.
    if (document.hidden) clearTimeout(answerTimer);
    else send({ cmd: "hello" });
  };
  document.addEventListener("visibilitychange", onVisibility);

  return () => {
    offSync();
    offPlayer();
    offProgress();
    stopCommands?.();
    clearInterval(ticking);
    clearInterval(alive);
    clearTimeout(reportTimer);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}
