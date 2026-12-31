import type { Firestore } from "firebase/firestore";
import { create } from "zustand";
import { getT } from "../i18n";
import { api, background, syncBridge } from "../lib/api";
import type { PartyMode, PartyNow, PartyRequest } from "../lib/party";
import type { Track } from "../lib/types";
import { insertTrack, usePlayer } from "../player/player";
import { toast } from "./ui";

/**
 * Party mode, the host's side: guests without the app read a QR code, and the page it opens (src/party) searches and
 * adds songs, or controls everything if the host lets it. lib/party.ts has how both sides talk through Firebase.
 *
 * Everything runs in this app: it does the guests' searches, puts their songs in its queue and tells them what's
 * playing. So it has to stay awake with the screen off (`background`, Android). Being in a library isn't needed.
 */
const KEY = "musike:party";
/** What guests see changes at most this often. */
const TELL_EVERY = 800;
const SHOW_NEXT = 30;
const RESULTS = 15;
/** Pause or skip asked for longer ago than this (the phone was asleep): the moment has passed. */
const CONTROL_TOO_OLD = 30_000;
/** More requests a minute than anyone taps: that guest isn't answered any more, and their ten places fill up. */
const PER_MINUTE = 60;

interface Party {
  id: string;
  mode: PartyMode;
  exp: number;
  /** Guests by their anonymous id. */
  guests: Record<string, string>;
  /** Song id → the guest who asked for it. */
  askedBy: Record<string, string>;
}

interface PartyState {
  party: Party | null;
  starting: boolean;
  /** The dialog with the QR code. */
  open: boolean;
  setOpen: (open: boolean) => void;
  start: () => Promise<void>;
  setMode: (mode: PartyMode) => void;
  end: () => Promise<void>;
}

/** This build can host parties (FastMusike apps; not the plain web version). */
export const canParty = !!syncBridge;

type Lib = typeof import("../lib/party");
let link: { db: Firestore; uid: string; lib: Lib } | null = null;
/** Firebase is only loaded once there is a party. */
async function connect() {
  if (link) return link;
  const [{ openDb }, lib] = await Promise.all([import("../lib/cloud"), import("../lib/party")]);
  link = { ...(await openDb()), lib };
  return link;
}

let stopRequests: (() => void) | null = null;
let endTimer: ReturnType<typeof setTimeout> | undefined;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let tellTimer: ReturnType<typeof setTimeout> | undefined;
let lastTold = "";
/** Songs found for guests: what they may ask for. */
const found = new Map<string, Track>();
const taken = new Set<string>();
const pace = new Map<string, number[]>();
/** Requests left unanswered (a guest sending too many), to clean up at the end. */
const ignored = new Set<string>();

function save(party: Party | null) {
  try {
    if (party) localStorage.setItem(KEY, JSON.stringify(party));
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode: the party won't survive closing the app */
  }
}

function read(): Party | null {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? "null") as Party | null;
    return p && typeof p.id === "string" ? p : null;
  } catch {
    return null;
  }
}

const change = (part: Partial<Party>) => {
  const party = useParty.getState().party;
  if (!party) return;
  const next = { ...party, ...part };
  useParty.setState({ party: next });
  save(next);
};

export const useParty = create<PartyState>((set, get) => ({
  party: null,
  starting: false,
  open: false,

  setOpen: (open) => set({ open }),

  start: async () => {
    if (get().party || get().starting) return;
    set({ starting: true });
    try {
      const { db, uid, lib } = await connect();
      const { id, exp } = await lib.createParty(db, uid, "add", nowFor({}));
      const party: Party = { id, exp, mode: "add", guests: {}, askedBy: {} };
      save(party);
      set({ party });
      host(party);
    } catch {
      toast(getT().party.failed, "error");
    } finally {
      set({ starting: false });
    }
  },

  setMode: (mode) => {
    const party = get().party;
    if (!party || !link) return;
    const before = party.mode;
    change({ mode });
    // The rules go by what's in Firebase: if it didn't get there, don't show it as done.
    void link.lib.updateParty(link.db, party.id, { mode }).catch(() => {
      if (get().party?.id === party.id) change({ mode: before });
    });
  },

  end: async () => {
    const party = get().party;
    if (!party) return;
    stopHosting();
    set({ party: null, open: false });
    toast(Date.now() >= party.exp ? getT().party.expired : getT().party.ended);
    await remove(party);
  },
}));

/** Takes the party out of Firebase. Without a connection now, the next start of the app does it (`over`). */
async function remove(party: Party) {
  save({ ...party, exp: 0 });
  try {
    const { db, lib } = await connect();
    await lib.deleteParty(db, party.id, Object.keys(party.guests), [...ignored]);
    if (read()?.id === party.id) save(null);
  } catch {
    /* next time */
  }
}

function stopHosting() {
  stopRequests?.();
  stopRequests = null;
  clearTimeout(endTimer);
  clearTimeout(retryTimer);
  clearTimeout(tellTimer);
  tellTimer = undefined;
  void background?.stay(false).catch(() => {});
}

function host(party: Party) {
  lastTold = "";
  void background?.stay(true).catch(() => {});
  clearTimeout(endTimer);
  endTimer = setTimeout(() => void useParty.getState().end(), Math.max(0, party.exp - Date.now()));
  listen(party.id);
  tell();
}

function listen(id: string) {
  const { db, lib } = link!;
  stopRequests?.();
  stopRequests = lib.watchRequests(db, id, (r) => void receive(id, r), () => {
    // Firebase closed the line (it retries by itself for a lost connection; this is anything else): open it again.
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => useParty.getState().party?.id === id && listen(id), 15_000);
  });
}

/** What's playing and what comes next, for the guests. */
function nowFor(askedBy: Record<string, string>): PartyNow {
  const p = usePlayer.getState();
  const song = (t: Track) => ({
    id: t.id,
    title: t.title,
    artist: t.artist,
    thumb: t.thumb,
    duration: t.duration,
    ...(askedBy[t.id] ? { by: askedBy[t.id] } : {}),
  });
  const current = p.queue[p.index];
  const next = p.queue.slice(p.index + 1, p.index + 1 + SHOW_NEXT);
  return {
    playing: p.status === "playing" || p.status === "loading",
    current: current ? song(current) : null,
    next: next.map(song),
    more: Math.max(0, p.queue.length - p.index - 1 - next.length),
  };
}

/** Tells the guests, a few changes together, and only when what they see changed. */
function tell() {
  tellTimer ??= setTimeout(() => {
    tellTimer = undefined;
    const { party } = useParty.getState();
    if (!party || !link) return;
    const now = nowFor(party.askedBy);
    const text = JSON.stringify(now);
    if (text === lastTold) return;
    lastTold = text;
    void link.lib.updateParty(link.db, party.id, { now }).catch(() => {
      if (lastTold === text) lastTold = "";
    });
  }, TELL_EVERY);
}

function tooFast(uid: string): boolean {
  const now = Date.now();
  const times = (pace.get(uid) ?? []).filter((t) => now - t < 60_000);
  times.push(now);
  pace.set(uid, times);
  return times.length > PER_MINUTE;
}

async function receive(id: string, r: PartyRequest) {
  const { party } = useParty.getState();
  if (!link || party?.id !== id) return;
  // Places are used again, so the time tells two requests in the same one apart.
  const key = `${r.id}@${r.at}`;
  if (taken.has(key)) return;
  taken.add(key);
  if (tooFast(r.by)) return void ignored.add(r.id);
  const { db, lib } = link;
  const name = r.name.trim() || "?";
  if (party.guests[r.by] !== name) {
    const isNew = !(r.by in party.guests);
    change({ guests: { ...party.guests, [r.by]: name } });
    if (isNew) toast(getT().party.joined(name));
  }
  try {
    await carryOut(id, r, name);
  } catch {
    /* one request that failed must not stop the others */
  }
  // Answered: its place is free again, and the guest's page sees that.
  await lib.dropRequest(db, id, r.id);
}

async function carryOut(id: string, r: PartyRequest, name: string) {
  const { db, lib } = link!;
  if (r.cmd === "hello") return;
  if (r.cmd === "search") {
    const q = r.arg.trim();
    if (!q) return;
    try {
      const songs = (await api.search(q, "song")).slice(0, RESULTS);
      for (const t of songs) found.set(t.id, t);
      await lib.writeResults(db, id, r.by, { q, at: Date.now(), songs: songs.map((t) => lib.toPartySong(t)) });
    } catch {
      await lib.writeResults(db, id, r.by, { q, at: Date.now(), songs: [], failed: true });
    }
    return;
  }
  if (r.cmd === "add") {
    const track = found.get(r.arg) ?? (await fromResults(id, r));
    const party = useParty.getState().party;
    if (track && party?.id === id) add(track, name, party);
    return;
  }

  // From here on, only with full control (the rules say so too; the mode may have changed on the way).
  if (useParty.getState().party?.mode !== "full" || Date.now() - r.at > CONTROL_TOO_OLD) return;
  const p = usePlayer.getState();
  const busy = p.status === "playing" || p.status === "loading";
  const current = p.queue[p.index]?.id;
  switch (r.cmd) {
    case "play":
      return busy ? undefined : p.toggle();
    case "pause":
      return busy ? p.toggle() : undefined;
    // `arg` is the song the guest saw playing: two people skipping the same song skip it once.
    case "next":
      return r.arg === current ? p.next() : undefined;
    case "prev":
      return r.arg === current ? p.prev() : undefined;
    case "jump":
    case "remove": {
      const i = p.queue.findIndex((t, at) => at > p.index && t.id === r.arg);
      if (i < 0) return;
      return r.cmd === "jump" ? p.jumpTo(i) : p.removeAt(i);
    }
  }
}

/** The app was restarted since that search: its results are still in Firebase, written by this app. */
async function fromResults(id: string, r: PartyRequest): Promise<Track | null> {
  const results = await link!.lib.readResults(link!.db, id, r.by);
  const song = results?.songs.find((s) => s.id === r.arg);
  return song ? { ...song, art: song.thumb, kind: "song" } : null;
}

function add(track: Track, name: string, party: Party) {
  const { queue, index } = usePlayer.getState();
  const upcoming = queue.slice(index + 1);
  const at = upcoming.findIndex((t) => t.id === track.id);
  // Already asked for, or playing right now: once is enough.
  if (queue[index]?.id === track.id || (at >= 0 && party.askedBy[track.id])) return;
  // It was coming later in the host's own list: asked for, it moves up.
  if (at >= 0) usePlayer.getState().removeAt(index + 1 + at);
  // After the current song and the requests already waiting there.
  let place = index + 1;
  const now = usePlayer.getState().queue;
  while (now[place] && party.askedBy[now[place]!.id]) place++;
  change({ askedBy: { ...party.askedBy, [track.id]: name } });
  insertTrack(track, place);
  toast(getT().party.added(name, track.title));
}

/** The guest who asked for this song, while the party is on. */
export const useAskedBy = (id: string) => useParty((s) => s.party?.askedBy[id]);

/** Goes on with a party that was on when the app closed; returns the cleanup. */
export function startPartyMode(): () => void {
  if (!canParty) return () => {};
  let stopped = false;
  const resume = async () => {
    const saved = read();
    if (!saved || stopped || useParty.getState().party) return;
    if (saved.exp <= Date.now()) return remove(saved);
    try {
      await connect();
      if (stopped || useParty.getState().party) return;
      useParty.setState({ party: saved });
      host(saved);
    } catch {
      /* offline: when the app comes back to the screen or online */
    }
  };
  const first = setTimeout(() => void resume(), 4000);
  const again = () => document.visibilityState === "visible" && void resume();
  document.addEventListener("visibilitychange", again);
  addEventListener("online", again);
  const offPlayer = usePlayer.subscribe((p, prev) => {
    if (!useParty.getState().party) return;
    if (p.queue !== prev.queue || p.index !== prev.index || p.status !== prev.status) tell();
  });
  return () => {
    stopped = true;
    clearTimeout(first);
    document.removeEventListener("visibilitychange", again);
    removeEventListener("online", again);
    offPlayer();
    if (useParty.getState().party) {
      stopHosting();
      useParty.setState({ party: null });
    }
  };
}
