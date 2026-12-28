import type { Track } from "../lib/types";
import type { PlayerState, Repeat, StatusNote, Status } from "./player";
import type { PlaySource } from "./source";

/**
 * Remote control between the devices of a library (FastMusike): what they say to each other.
 *
 * The device in control sends commands to the other one (lib/cloud.ts, sendCommand); that one carries them out in its
 * own player and answers with its state, the same document "continue where you left off" uses, which also lists the
 * last commands it carried out (`did`). stores/control.ts has both sides.
 */
export type RemoteCommand =
  /** Nothing to do, just answer with the current state: "are you there?". */
  | { cmd: "hello" }
  | { cmd: "play" | "pause" | "next" | "prev" | "clear" }
  | { cmd: "seek"; to: number }
  | { cmd: "volume"; value: number }
  | { cmd: "muted" | "shuffle" | "autoRadio"; on: boolean }
  | { cmd: "repeat"; mode: Repeat }
  /** `i`: the place in the queue; `id`: the song expected there (the queue may have changed meanwhile). */
  | { cmd: "jump" | "remove"; i: number; id: string }
  | { cmd: "list"; tracks: Track[]; start: number; source: PlaySource | null }
  /** Takes over the music of the device that sends it. */
  | { cmd: "from"; tracks: Track[]; index: number; position: number; source: PlaySource | null }
  | { cmd: "track" | "after" | "add" | "radio"; track: Track };

/** What a controlled device reports besides the queue and the position. */
export interface RemoteState {
  status: Status;
  statusText: StatusNote | null;
  duration: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: Repeat;
  autoRadio: boolean;
}

export const remoteStateOf = (p: PlayerState): RemoteState => ({
  status: p.status,
  statusText: p.statusText,
  duration: Number.isFinite(p.duration) ? p.duration : 0,
  volume: p.volume,
  muted: p.muted,
  shuffle: p.shuffle,
  repeat: p.repeat,
  autoRadio: p.autoRadio,
});

/** Commands this device carried out, newest last: the answer the other device waits for. */
const done: string[] = [];
export const doneCommands = (): string[] => done.slice();
export function markDone(id: string) {
  done.push(id);
  if (done.length > 12) done.shift();
}

/** After its last command, a device counts as controlled (and reports every change at once) for this long. */
const SESSION = 6 * 60_000;
let controlledUntil = 0;
export const isControlled = () => Date.now() < controlledUntil;
/** Returns whether a session just started. */
export function extendControl(): boolean {
  const started = !isControlled();
  controlledUntil = Date.now() + SESSION;
  return started;
}

/** Firestore holds 1 MB a document: a long list goes with as many songs as fit, from a little before the first to play. */
const MAX_CHARS = 700_000;
const MAX_SONGS = 1000;
export function fitTracks(tracks: Track[], start: number): { tracks: Track[]; start: number } {
  const from = tracks.length > MAX_SONGS ? Math.max(0, Math.min(start - 50, tracks.length - MAX_SONGS)) : 0;
  let out = tracks.slice(from, from + MAX_SONGS);
  const at = start - from;
  // Never cut the song to play itself.
  for (let size = JSON.stringify(out).length; size > MAX_CHARS && out.length > at + 1; size = JSON.stringify(out).length) {
    out = out.slice(0, Math.max(at + 1, Math.floor(out.length * Math.min(0.9, MAX_CHARS / size))));
  }
  return { tracks: out, start: at };
}

/** Where song `id` is in the queue: at `i`, or wherever it moved to (-1: not there any more). */
export const locate = (queue: Track[], i: number, id: string) => (queue[i]?.id === id ? i : queue.findIndex((t) => t.id === id));
