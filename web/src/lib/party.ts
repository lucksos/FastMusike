import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Firestore,
} from "firebase/firestore";
import type { Track } from "./types";

/**
 * Party mode on Firebase: what the host (the app, stores/party.ts) and the guests (the page the QR code opens,
 * src/party) say to each other. firestore.rules has who may do what.
 *
 *   parties/{id}                 { host, mode, exp, now }   `now`: what's playing and what comes next, as JSON
 *   parties/{id}/requests/{uid}_{0-9}  { by, name, at, cmd, arg }  what guests ask; removed when answered
 *   parties/{id}/results/{uid}   { json }                   the answer to that guest's last search
 *
 * Guests only send song ids that came from the host's own search, so nothing they write ends up in the player.
 */
export type PartyMode = "add" | "full";
export type PartyCommand = "hello" | "search" | "add" | "play" | "pause" | "next" | "prev" | "jump" | "remove";

/** A party never outlives this, even if the app that started it is gone. */
export const PARTY_HOURS = 12;
export const NAME_MAX = 24;
export const QUERY_MAX = 120;
/** Requests one guest can have waiting (the rules have the same number). */
const SLOTS = 10;

/** 20 letters and digits, as Firestore makes them: can't be guessed. */
export const PARTY_ID = /^[A-Za-z0-9]{20}$/;

export interface PartySong {
  id: string;
  title: string;
  artist: string;
  thumb: string;
  duration: number;
  /** The guest who asked for it. */
  by?: string;
}

export interface PartyNow {
  playing: boolean;
  current: PartySong | null;
  next: PartySong[];
  /** Songs after those in `next`. */
  more: number;
}

export interface PartyRequest {
  id: string;
  by: string;
  name: string;
  at: number;
  cmd: PartyCommand;
  arg: string;
}

export interface PartyResults {
  q: string;
  /** When it was answered: the same search twice still counts as news. */
  at: number;
  songs: PartySong[];
  failed?: boolean;
}

export const toPartySong = (t: Track, by?: string): PartySong => ({
  id: t.id,
  title: t.title,
  artist: t.artist,
  thumb: t.thumb,
  duration: t.duration,
  ...(by ? { by } : {}),
});

const partyRef = (db: Firestore, id: string) => doc(db, "parties", id);
const requestsRef = (db: Firestore, id: string) => collection(db, "parties", id, "requests");
const resultsRef = (db: Firestore, id: string, uid: string) => doc(db, "parties", id, "results", uid);

// The host's side.

export async function createParty(db: Firestore, uid: string, mode: PartyMode, now: PartyNow): Promise<{ id: string; exp: number }> {
  const id = doc(collection(db, "parties")).id;
  const exp = Date.now() + PARTY_HOURS * 3600_000;
  // A transaction, because it fails without a connection instead of waiting for one.
  await runTransaction(db, async (tx) => {
    tx.set(partyRef(db, id), { host: uid, mode, exp: Timestamp.fromMillis(exp), now: JSON.stringify(now) });
  });
  return { id, exp };
}

export const updateParty = (db: Firestore, id: string, change: { mode?: PartyMode; now?: PartyNow }) =>
  updateDoc(partyRef(db, id), {
    ...(change.mode ? { mode: change.mode } : {}),
    ...(change.now ? { now: JSON.stringify(change.now) } : {}),
  });

export function watchRequests(db: Firestore, id: string, onRequest: (r: PartyRequest) => void, onError: () => void): () => void {
  return onSnapshot(
    query(requestsRef(db, id), orderBy("at")),
    (snap) => {
      for (const change of snap.docChanges()) {
        if (change.type !== "added") continue;
        const d = change.doc.data();
        onRequest({
          id: change.doc.id,
          by: String(d.by),
          name: String(d.name),
          at: (d.at as Timestamp).toMillis(),
          cmd: d.cmd as PartyCommand,
          arg: String(d.arg),
        });
      }
    },
    onError,
  );
}

export const dropRequest = (db: Firestore, id: string, request: string) => deleteDoc(doc(requestsRef(db, id), request)).catch(() => {});

export const writeResults = (db: Firestore, id: string, uid: string, results: PartyResults) =>
  setDoc(resultsRef(db, id, uid), { json: JSON.stringify(results) });

export async function readResults(db: Firestore, id: string, uid: string): Promise<PartyResults | null> {
  const snap = await getDoc(resultsRef(db, id, uid));
  return snap.exists() ? (JSON.parse(String(snap.data().json)) as PartyResults) : null;
}

/** Ends it: what guests wrote and got goes first, because the rules ask the party itself who its host is. */
export async function deleteParty(db: Firestore, id: string, guests: string[], requests: string[]): Promise<void> {
  await Promise.all([
    ...requests.map((r) => dropRequest(db, id, r)),
    ...guests.map((uid) => deleteDoc(resultsRef(db, id, uid)).catch(() => {})),
  ]);
  await deleteDoc(partyRef(db, id));
}

// The guests' side.

/** `onChange(null)`: over, or never existed. */
export function watchParty(db: Firestore, id: string, onChange: (p: { mode: PartyMode; now: PartyNow } | null) => void): () => void {
  return onSnapshot(
    partyRef(db, id),
    (snap) => {
      const d = snap.data();
      // From the local copy while the connection starts: not there yet isn't the same as over.
      if (!d && snap.metadata.fromCache) return;
      onChange(d ? { mode: d.mode as PartyMode, now: JSON.parse(String(d.now)) as PartyNow } : null);
    },
    () => onChange(null),
  );
}

export function watchResults(db: Firestore, id: string, uid: string, onChange: (r: PartyResults) => void): () => void {
  return onSnapshot(
    resultsRef(db, id, uid),
    (snap) => {
      if (snap.exists()) onChange(JSON.parse(String(snap.data().json)) as PartyResults);
    },
    () => {},
  );
}

export interface GuestLine {
  /** False when it can't go: too many waiting, or refused (the party ended, or guests may only add songs). */
  send(name: string, cmd: PartyCommand, arg?: string): Promise<boolean>;
  stop(): void;
}

/** This guest's requests. `onWaiting`: how many the host hasn't answered yet, and since when the oldest one waits. */
export function openLine(db: Firestore, id: string, uid: string, onWaiting: (since: number | null) => void): GuestLine {
  /** Occupied places, and since when (this phone's clock). */
  const waiting = new Map<string, number>();
  const tell = () => onWaiting(waiting.size ? Math.min(...waiting.values()) : null);
  const stop = onSnapshot(
    query(requestsRef(db, id), where("by", "==", uid)),
    (snap) => {
      for (const change of snap.docChanges()) {
        if (change.type === "removed") waiting.delete(change.doc.id);
        else if (!waiting.has(change.doc.id)) waiting.set(change.doc.id, Date.now());
      }
      tell();
    },
    () => {},
  );
  return {
    stop,
    async send(name, cmd, arg = "") {
      const slot = Array.from({ length: SLOTS }, (_, i) => `${uid}_${i}`).find((s) => !waiting.has(s));
      if (!slot) return false;
      waiting.set(slot, Date.now());
      tell();
      try {
        await setDoc(doc(requestsRef(db, id), slot), { by: uid, name, at: serverTimestamp(), cmd, arg });
        return true;
      } catch {
        waiting.delete(slot);
        tell();
        return false;
      }
    },
  };
}
