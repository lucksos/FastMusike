import { initializeApp, type FirebaseApp } from "firebase/app";
import { browserLocalPersistence, connectAuthEmulator, indexedDBLocalPersistence, initializeAuth, signInAnonymously, type Auth } from "firebase/auth";
import {
  connectFirestoreEmulator,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  collection,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
  type Firestore,
} from "firebase/firestore";
import type { RemoteCommand, RemoteState } from "../player/remote";
import type { Collections } from "./sync";

/**
 * FastMusike's link between devices, on Firebase (project "MeusApps"). Loaded only when a library is set up
 * (stores/cloud.ts imports this file on demand), so the app doesn't carry it otherwise.
 *
 * No Google sign-in: each installed app is an anonymous Firebase user (uid), and devices join a library with a short
 * code that a device already in it shows and then accepts. firestore.rules (repo root) only lets the devices listed
 * in a library read or write it.
 *
 *   users/{uid}                      { lib }                     which library this device is in
 *   libraries/{lib}                  { owner, createdAt, members: { uid: { name, platform, addedAt } } }
 *   libraries/{lib}/sync/head        { rev, parts, at, by }      the shared playlists and favorites...
 *   libraries/{lib}/sync/r{rev}-{i}  { data }                    ...as JSON split into parts (1 MB per document)
 *   libraries/{lib}/devices/{uid}    { name, platform, seen, now } what each device is playing ("continue")
 *   libraries/{lib}/devices/{uid}/commands/{id} { by, name, at, json } remote control: what that device should do
 *   parties/{id}...                  party mode, see lib/party.ts
 *   invites/{code}                   { lib, by, exp, joiners: { uid: info }, accepted: { uid: true }, refused }
 *
 * This configuration isn't a secret: every app that uses Firebase ships it. The rules protect the data.
 */
const config = {
  apiKey: "AIzaSyCXZa09ZqUCtTWTYYSCzYcFpSgWjNXxf_M",
  authDomain: "meusapps-513618.firebaseapp.com",
  projectId: "meusapps-513618",
  storageBucket: "meusapps-513618.firebasestorage.app",
  messagingSenderId: "310482701015",
  appId: "1:310482701015:web:d96ae7e88d0ab6edacbe92",
};

export type Platform = "android" | "ios" | "windows" | "web";

export interface DeviceInfo {
  name: string;
  platform: Platform;
}

export interface Member extends DeviceInfo {
  uid: string;
  addedAt: number;
}

/** What a device is playing, for "continue where you left off" on another one. */
export interface NowDoc {
  at: number;
  playing: boolean;
  queue: unknown[];
  /** Where that queue came from (player/source.ts); missing when written by older versions. */
  source?: unknown;
  index: number;
  position: number;

  // Remote control (player/remote.ts); missing when written by older versions.
  /** Where the queue above starts in that device's whole queue. */
  start?: number;
  state?: RemoteState;
  /** The last commands that device carried out. */
  did?: string[];
  /** "Continue where you left off" is off there: only for remote control, not to be offered. */
  hidden?: boolean;
}

/** A remote control command that arrived for this device. */
export interface IncomingCommand {
  id: string;
  /** The device that sent it, and its name. */
  by: string;
  name: string;
  /** When the server got it (ms). */
  at: number;
  command: RemoteCommand;
}

export interface DeviceDoc extends DeviceInfo {
  uid: string;
  /** Last time the app was open there (ms). */
  seen: number;
  now: NowDoc | null;
  /** Lets the other devices control it; null when written by a version without remote control. */
  controllable: boolean | null;
}

export interface Invite {
  code: string;
  lib: string;
  exp: number;
  joiners: (DeviceInfo & { uid: string })[];
  accepted: string[];
  refused: string[];
}

/** The stored JSON is cut in parts of this many characters: even all-accented text stays under 1 MB a document. */
const PART = 300_000;
/** How long a code shown by "Add a device" stays valid. */
export const INVITE_MINUTES = 10;
/** No 0/O, 1/I/L: easy to read out and type. */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

export class CloudError extends Error {
  constructor(
    readonly kind: "conflict" | "denied" | "notFound" | "expired" | "offline",
    message = kind,
  ) {
    super(message);
  }
}

const denied = (e: unknown) => (e as { code?: string })?.code === "permission-denied";

export function newCode(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join("");
}

/** "k7p 4qx" → "K7P4QX" (lower case, spaces and dashes forgiven). */
export function cleanCode(input: string): string {
  return input.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, 6);
}

export interface Cloud {
  uid: string;
  /** The library this device is in, or null. */
  myLibrary(): Promise<string | null>;
  createLibrary(me: DeviceInfo): Promise<string>;
  /** This device leaves (its own data stays on it). */
  leave(lib: string): Promise<void>;
  watchMembers(lib: string, onChange: (members: Member[] | null) => void): () => void;
  removeMember(lib: string, uid: string): Promise<void>;

  createInvite(lib: string): Promise<string>;
  watchInvite(code: string, onChange: (invite: Invite | null) => void): () => void;
  accept(invite: Invite, joiner: DeviceInfo & { uid: string }): Promise<void>;
  refuse(invite: Invite, uid: string): Promise<void>;
  dropInvite(code: string): Promise<void>;
  /** Asks to join with a code; then watchInvite tells when it's accepted (or refused). */
  requestJoin(code: string, me: DeviceInfo): Promise<Invite>;
  /** After being accepted: remembers the library for this device. */
  joined(lib: string): Promise<void>;

  readSync(lib: string): Promise<{ rev: number; data: Collections } | null>;
  /** Just the version number of the shared playlists (one read): 0 when nothing was written yet. */
  readRev(lib: string): Promise<number>;
  /** Writes only if nobody wrote since `rev` (else CloudError "conflict"). Returns the new rev. */
  writeSync(lib: string, rev: number, data: Collections): Promise<number>;
  watchSync(lib: string, onChange: (rev: number, by: string) => void): () => void;

  /** Name and "seen"; with `now`, also what's playing (merged into what's there: the queue can be left out). */
  writeDevice(lib: string, info: DeviceInfo, now?: Partial<NowDoc> | null): Promise<void>;
  readDevices(lib: string): Promise<DeviceDoc[]>;
  watchDevices(lib: string, onChange: (devices: DeviceDoc[]) => void): () => void;
  forgetDevice(lib: string, uid: string): Promise<void>;
  watchDevice(lib: string, uid: string, onChange: (device: DeviceDoc | null) => void): () => void;
  /** Whether the other devices may control this one. */
  setControllable(lib: string, on: boolean): Promise<void>;

  newCommandId(): string;
  /** Sends a command to another device. Fails when offline, rather than arriving much later. */
  sendCommand(lib: string, to: string, id: string, name: string, command: RemoteCommand): Promise<void>;
  dropCommand(lib: string, to: string, id: string): Promise<void>;
  /** The commands sent to this device, in order. Each must be dropped once taken. */
  watchCommands(lib: string, onCommand: (c: IncomingCommand) => void): () => void;
}

let started: Promise<Cloud> | null = null;
let connected: Promise<{ db: Firestore; uid: string }> | null = null;

/** The database and this app's (or, on the party page, this guest's) anonymous user. */
export function openDb(): Promise<{ db: Firestore; uid: string }> {
  connected ??= connect().catch((e) => {
    connected = null;
    throw e;
  });
  return connected;
}

/** Signs in (anonymously, once per installed app) and gives the API. */
export function openCloud(): Promise<Cloud> {
  started ??= openDb().then(({ db, uid }) => makeCloud(db, uid)).catch((e) => {
    started = null;
    throw e;
  });
  return started;
}

let app: FirebaseApp | null = null;
let auth: Auth | null = null;
async function connect(): Promise<{ db: Firestore; uid: string }> {
  // Kept between attempts: a first try without a connection must not get in the way of the next.
  app ??= initializeApp(config, "fastmusike");
  // Only the anonymous sign-in, kept on the device: initializeAuth leaves out Google/Apple sign-in pages and reCAPTCHA.
  auth ??= initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
  if (import.meta.env.MODE === "emulator") connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  await auth.authStateReady();
  const user = auth.currentUser ?? (await signInAnonymously(auth)).user;
  const db = getFirestore(app);
  // Development only: the page's own test against the Firebase emulators (vite --mode emulator).
  if (import.meta.env.MODE === "emulator") connectFirestoreEmulator(db, "127.0.0.1", 8080);
  return { db, uid: user.uid };
}

export function makeCloud(db: Firestore, uid: string): Cloud {
  const libRef = (lib: string) => doc(db, "libraries", lib);
  const headRef = (lib: string) => doc(db, "libraries", lib, "sync", "head");
  const partRef = (lib: string, rev: number, i: number) => doc(db, "libraries", lib, "sync", `r${rev}-${i}`);
  const inviteRef = (code: string) => doc(db, "invites", code);
  const userRef = doc(db, "users", uid);
  const commandsRef = (lib: string, device: string) => collection(db, "libraries", lib, "devices", device, "commands");

  const toInvite = (code: string, d: Record<string, unknown>): Invite => ({
    code,
    lib: String(d.lib),
    exp: (d.exp as Timestamp).toMillis(),
    joiners: Object.entries((d.joiners ?? {}) as Record<string, DeviceInfo>).map(([id, info]) => ({ uid: id, ...info })),
    accepted: Object.keys((d.accepted ?? {}) as object),
    refused: Object.keys((d.refused ?? {}) as object),
  });

  const toDevice = (id: string, d: Record<string, unknown>): DeviceDoc => ({
    uid: id,
    name: String(d.name ?? ""),
    platform: (d.platform as Platform) ?? "web",
    seen: Number(d.seen ?? 0),
    now: (d.now as NowDoc | undefined) ?? null,
    controllable: typeof d.controllable === "boolean" ? d.controllable : null,
  });

  return {
    uid,

    async myLibrary() {
      try {
        const snap = await getDoc(userRef);
        return snap.exists() ? String(snap.data().lib) : null;
      } catch (e) {
        if (denied(e)) return null;
        throw e;
      }
    },

    async createLibrary(me) {
      const lib = doc(collection(db, "libraries")).id;
      const batch = writeBatch(db);
      batch.set(libRef(lib), { owner: uid, createdAt: Date.now(), members: { [uid]: { ...me, addedAt: Date.now() } } });
      batch.set(userRef, { lib });
      await batch.commit();
      return lib;
    },

    async leave(lib) {
      await deleteDoc(doc(db, "libraries", lib, "devices", uid)).catch(() => {});
      await updateDoc(libRef(lib), { [`members.${uid}`]: deleteField() }).catch(() => {});
      await deleteDoc(userRef).catch(() => {});
    },

    watchMembers(lib, onChange) {
      return onSnapshot(
        libRef(lib),
        (snap) => {
          const members = (snap.data()?.members ?? {}) as Record<string, Omit<Member, "uid">>;
          onChange(Object.entries(members).map(([id, m]) => ({ uid: id, ...m })));
        },
        // Not allowed any more: this device was removed from the library on another one.
        () => onChange(null),
      );
    },

    async removeMember(lib, other) {
      await updateDoc(libRef(lib), { [`members.${other}`]: deleteField() });
      await deleteDoc(doc(db, "libraries", lib, "devices", other)).catch(() => {});
    },

    async createInvite(lib) {
      for (let attempt = 0; ; attempt++) {
        const code = newCode();
        try {
          await setDoc(inviteRef(code), {
            lib,
            by: uid,
            exp: Timestamp.fromMillis(Date.now() + INVITE_MINUTES * 60_000),
            joiners: {},
            accepted: {},
            refused: {},
          });
          return code;
        } catch (e) {
          // A code still in use by someone else can't be overwritten (rules): try another.
          if (!denied(e) || attempt >= 3) throw e;
        }
      }
    },

    watchInvite(code, onChange) {
      return onSnapshot(
        inviteRef(code),
        (snap) => onChange(snap.exists() ? toInvite(code, snap.data()) : null),
        () => onChange(null),
      );
    },

    async accept(invite, joiner) {
      const batch = writeBatch(db);
      batch.update(libRef(invite.lib), {
        [`members.${joiner.uid}`]: { name: joiner.name, platform: joiner.platform, addedAt: Date.now() },
      });
      batch.update(inviteRef(invite.code), { [`accepted.${joiner.uid}`]: true });
      await batch.commit();
    },

    async refuse(invite, other) {
      await updateDoc(inviteRef(invite.code), { [`refused.${other}`]: true });
    },

    async dropInvite(code) {
      await deleteDoc(inviteRef(code)).catch(() => {});
    },

    async requestJoin(code, me) {
      let snap;
      try {
        snap = await getDoc(inviteRef(code));
      } catch (e) {
        if (denied(e)) throw new CloudError("notFound");
        throw e;
      }
      if (!snap.exists()) throw new CloudError("notFound");
      const invite = toInvite(code, snap.data());
      if (invite.exp < Date.now()) throw new CloudError("expired");
      try {
        await updateDoc(inviteRef(code), { [`joiners.${uid}`]: { name: me.name, platform: me.platform } });
      } catch (e) {
        if (denied(e)) throw new CloudError("expired");
        throw e;
      }
      return invite;
    },

    async joined(lib) {
      await setDoc(userRef, { lib });
    },

    async readSync(lib) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const head = await getDoc(headRef(lib));
        if (!head.exists()) return null;
        const { rev, parts } = head.data() as { rev: number; parts: number };
        const docs = await Promise.all(Array.from({ length: parts }, (_, i) => getDoc(partRef(lib, rev, i))));
        // Parts of an older version, already replaced while reading: read again.
        if (docs.some((d) => !d.exists())) continue;
        const json = docs.map((d) => String(d.data()!.data)).join("");
        return { rev, data: JSON.parse(json) as Collections };
      }
      throw new CloudError("conflict");
    },

    async readRev(lib) {
      const head = await getDoc(headRef(lib));
      return head.exists() ? Number(head.data().rev) : 0;
    },

    async writeSync(lib, rev, data) {
      const json = JSON.stringify({ favorites: data.favorites, playlists: data.playlists });
      const chunks: string[] = [];
      for (let i = 0; i < json.length; i += PART) chunks.push(json.slice(i, i + PART));
      const next = rev + 1;
      let oldParts = 0;
      await runTransaction(db, async (tx) => {
        const head = await tx.get(headRef(lib));
        const current = head.exists() ? Number(head.data().rev) : 0;
        if (current !== rev) throw new CloudError("conflict");
        oldParts = head.exists() ? Number(head.data().parts) : 0;
        chunks.forEach((data, i) => tx.set(partRef(lib, next, i), { data }));
        tx.set(headRef(lib), { rev: next, parts: chunks.length, at: Date.now(), by: uid });
      });
      // The old version's parts: nobody needs them once the new head is there.
      if (oldParts) {
        const batch = writeBatch(db);
        for (let i = 0; i < oldParts; i++) batch.delete(partRef(lib, rev, i));
        await batch.commit().catch(() => {});
      }
      return next;
    },

    watchSync(lib, onChange) {
      return onSnapshot(
        headRef(lib),
        (snap) => {
          if (snap.exists() && !snap.metadata.hasPendingWrites) onChange(Number(snap.data().rev), String(snap.data().by));
        },
        () => {},
      );
    },

    async writeDevice(lib, info, now) {
      const data: Record<string, unknown> = { name: info.name, platform: info.platform, seen: Date.now() };
      if (now !== undefined) data.now = now;
      await setDoc(doc(db, "libraries", lib, "devices", uid), data, { merge: true });
    },

    async readDevices(lib) {
      const snap = await getDocs(collection(db, "libraries", lib, "devices"));
      return snap.docs.map((d) => toDevice(d.id, d.data()));
    },

    watchDevices(lib, onChange) {
      return onSnapshot(
        collection(db, "libraries", lib, "devices"),
        (snap) => onChange(snap.docs.map((d) => toDevice(d.id, d.data()))),
        () => {},
      );
    },

    async forgetDevice(lib, other) {
      await deleteDoc(doc(db, "libraries", lib, "devices", other)).catch(() => {});
    },

    watchDevice(lib, other, onChange) {
      return onSnapshot(
        doc(db, "libraries", lib, "devices", other),
        (snap) => onChange(snap.exists() ? toDevice(snap.id, snap.data()) : null),
        () => onChange(null),
      );
    },

    async setControllable(lib, controllable) {
      await setDoc(doc(db, "libraries", lib, "devices", uid), { controllable }, { merge: true });
    },

    newCommandId: () => doc(commandsRef("-", "-")).id,

    async sendCommand(lib, to, id, name, command) {
      // A transaction, because a plain write made offline would wait and be sent whenever the connection came back.
      // As JSON: Firestore refuses undefined fields, and indexes every field of every song.
      await runTransaction(db, async (tx) => {
        tx.set(doc(commandsRef(lib, to), id), { by: uid, name, at: serverTimestamp(), json: JSON.stringify(command) });
      });
    },

    async dropCommand(lib, to, id) {
      await deleteDoc(doc(commandsRef(lib, to), id)).catch(() => {});
    },

    watchCommands(lib, onCommand) {
      return onSnapshot(
        query(commandsRef(lib, uid), orderBy("at")),
        (snap) => {
          for (const change of snap.docChanges()) {
            if (change.type !== "added") continue;
            const d = change.doc.data();
            try {
              onCommand({
                id: change.doc.id,
                by: String(d.by),
                name: String(d.name),
                at: (d.at as Timestamp).toMillis(),
                command: JSON.parse(String(d.json)) as RemoteCommand,
              });
            } catch {
              void deleteDoc(change.doc.ref).catch(() => {}); // unreadable: don't trip on it every time
            }
          }
        },
        () => {},
      );
    },
  };
}
