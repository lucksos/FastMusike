import { Capacitor, registerPlugin } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { msg, tr, type MsgKey } from "../../../server/src/i18n";
import * as library from "../../../server/src/library";
import { HttpError, VIDEO_ID } from "../../../server/src/types";
import { getLang, getT } from "../i18n";
import { ApiError, type BackgroundBridge, type MusikeApi, type SyncBridge, type SystemInfo } from "../lib/apiTypes";
import "./android";
import { media } from "./media";
import { androidAudioBridge, audioEngine, nativePlayerLog, setAudioEngine } from "./audio";
import { androidDrive } from "./drive";
import { androidIdentify, iosIdentify } from "./identify";
import { Files, offlineUrl } from "./files";
import { localPath, makeOffline } from "./offline";
import { nativeStorage } from "./storage";

/** The YouTube side (youtubei.js and the code that uses it), fetched on first use: see native/youtube.ts. */
let youtube: Promise<typeof import("./youtube")> | null = null;
const yt = () => (youtube ??= import("./youtube"));

// Warm it up once the first screen is up, so the first search doesn't wait for it either.
const idle = (globalThis as { requestIdleCallback?: (fn: () => void, o?: { timeout: number }) => void }).requestIdleCallback;
if (idle) idle(() => void yt(), { timeout: 2500 });
else setTimeout(() => void yt(), 1200);

// The Android backend: the Musike server's own code (search, genres, artists, albums, library), running on the
// phone instead of behind HTTP. The build swaps lib/api.ts for this module (see vite.config.ts).
export * from "../lib/apiTypes";

library.useLibraryStorage(nativeStorage);

const android = Capacitor.getPlatform() === "android";
const ios = Capacitor.getPlatform() === "ios";
/** The iPhone build carries a Google "iOS" OAuth client (GitHub secret GOOGLE_IOS_CLIENT_ID): Drive is offered then. */
const iosDrive = ios && import.meta.env.VITE_FASTMUSIKE_IOS_DRIVE === "1";

const fail = (status: number, key: MsgKey) => new ApiError(status, tr(getLang(), msg(key)));

/** Runs a server function and turns its errors into what the app expects, in the app's language. */
async function call<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  try {
    const result = await fn();
    // The work can't be cancelled midway, but a caller that gave up must not get the result.
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    return result;
  } catch (e) {
    if (e instanceof HttpError) throw new ApiError(e.status, tr(getLang(), e.text), e.code);
    if (e instanceof ApiError || (e as Error).name === "AbortError") throw e;
    throw new ApiError(500, (e as Error).message || getT().player.serverDown);
  }
}

const tracks = (list: unknown[]) => list.slice(0, library.MAX_TRACKS).map(library.sanitizeTrack);

const SYSTEM: SystemInfo = {
  ytdlp: { path: "built-in", version: null, channel: "stable", latest: { stable: null, nightly: null }, updateAvailable: false },
  deno: "built-in",
  ffmpeg: null,
  canInstall: false,
  job: null,
};

export const api: MusikeApi = {
  search: (q, type, signal) =>
    call(async () => {
      if (!q.trim()) throw fail(400, "emptyQuery");
      return (await yt()).search(q.trim().slice(0, 200), type, getLang());
    }, signal),
  suggest: (q, signal) =>
    call(async () => (await yt()).suggestions(q.trim().slice(0, 100), getLang()).catch(() => []), signal),
  radio: (id) => call(async () => (await yt()).radio(id)),
  genres: () => call(async () => (await yt()).genres(getLang())),
  genre: (id, signal) =>
    call(async () => {
      const y = await yt();
      if (!y.GENRE_ID.test(id)) throw fail(400, "invalidGenre");
      return y.genre(id, getLang());
    }, signal),
  genreArtists: (id, offset) => call(async () => (await yt()).genreArtists(id, offset, getLang())),
  artist: (id, signal) =>
    call(async () => {
      const y = await yt();
      if (!y.ARTIST_ID.test(id)) throw fail(400, "invalidArtist");
      return y.artist(id, getLang());
    }, signal),
  album: (id, signal) =>
    call(async () => {
      const y = await yt();
      if (!y.ALBUM_ID.test(id)) throw fail(400, "invalidAlbum");
      return y.album(id, getLang());
    }, signal),
  searchAlbums: (q, signal) => call(async () => (await yt()).searchAlbums(q.trim().slice(0, 200), getLang()), signal),
  ytPlaylist: (id, signal) => call(async () => (await yt()).playlist(id, getLang()), signal),
  trackInfo: (id, signal) =>
    call(async () => {
      if (!VIDEO_ID.test(id)) throw fail(400, "invalidVideoId");
      return (await yt()).trackInfo(id, getLang());
    }, signal),
  videoFor: (t) => call(async () => (await yt()).findVideoFor(t.id, t.title, t.artist, t.duration)),
  prepare: (id, signal) =>
    call(async () => {
      if (!VIDEO_ID.test(id)) throw fail(400, "invalidVideoId");
      // Kept on the phone: nothing to warm up.
      if (await localPath(id)) return { id, title: "", duration: 0, hasSdVideo: false };
      const r = await (await yt()).resolveAudio(id);
      return { id, title: r.title, duration: r.duration, hasSdVideo: false };
    }, signal),

  library: () => call(() => library.getLibrary()),
  addFavorite: (t) => call(async () => ({ favorites: await library.addFavorite(library.sanitizeTrack(t)) })),
  addFavorites: (list) => call(async () => ({ favorites: await library.addFavorites(tracks(list)) })),
  removeFavorite: (id) => call(async () => ({ favorites: await library.removeFavorite(id) })),
  pushHistory: (t) => call(async () => ({ history: await library.pushHistory(library.sanitizeTrack(t)) })),
  createPlaylist: (name, list = []) => call(() => library.createPlaylist(name, tracks(list))),
  renamePlaylist: (id, name) => call(() => library.renamePlaylist(id, name)),
  deletePlaylist: (id) => call(() => library.deletePlaylist(id)),
  addToPlaylist: (id, t) => call(() => library.addToPlaylist(id, Array.isArray(t) ? tracks(t) : library.sanitizeTrack(t))),
  removeFromPlaylist: (id, trackId) => call(() => library.removeFromPlaylist(id, trackId)),
  importLibrary: (backup, mode) =>
    call(async () => {
      const b = (backup ?? {}) as { format?: unknown; version?: unknown; library?: unknown };
      if (b.format !== "musike-backup") throw fail(400, "notBackup");
      if (typeof b.version !== "number" || b.version > 1) throw fail(400, "newerBackup");
      return library.importLibrary(b.library, mode);
    }),

  system: async () => SYSTEM,
  updateYtdlp: async () => {
    throw new ApiError(400, "yt-dlp isn't used on this device.");
  },
};

/** On the phone, the media element plays YouTube's stream directly: resolved here, no proxy needed. */
export const streamSource = async (id: string): Promise<string> => {
  // A song kept for offline listening plays from the phone, with or without a connection.
  const local = await localPath(id);
  if (local) return offlineUrl(local);
  return (await (await yt()).resolveAudio(id)).url;
};

/** A stream that wouldn't play: the next try asks YouTube again, through another client if this one's link was refused. */
export async function forgetStream(url: string, refused: boolean): Promise<void> {
  if (!url || url.includes("/_fastmusike_offline_/")) return;
  (await yt()).forgetUrl(url, refused);
}

export async function explainStreamError(url: string, reason?: string): Promise<{ message: string }> {
  // The player's short reason ("403") goes along, so a report says which way it failed.
  const failed = reason ? `${getT().player.streamFailed} (${reason})` : getT().player.streamFailed;
  if (url.includes("/_fastmusike_offline_/")) return { message: failed };
  (await yt()).forgetUrl(url, true);
  if (!navigator.onLine) return { message: getT().player.offline };
  // The WebView's own player can't present the identity YouTube expects (see MusikeAudioPlugin.agentFor).
  if (android && audioEngine() === "webview") return { message: getT().player.webviewRefused };
  return { message: failed };
}

/** Backups: Android's "Save as" (any folder, the SD card, a cloud drive's own picker); the share sheet on iOS. */
export async function saveFile(name: string, text: string): Promise<boolean> {
  if (android) return (await Files.saveAs({ name, text, mime: "application/json" })).saved;
  const { uri } = await Filesystem.writeFile({ path: name, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 });
  await Share.share({ title: name, files: [uri] });
  return true;
}

export const systemMedia = media;

export { updater } from "./updater";
export { webUpdates } from "./webUpdate";

/** Offline songs and the Drive backup: FastMusike on Android and iPhone (MusikeFiles / MusikeGoogle, Java or Swift). */
export const offline =
  android || ios
    ? makeOffline(
      async (id) => (await yt()).resolveAudio(id),
      (url) => void yt().then((y) => y.forgetUrl(url)),
    )
  : null;
export const drive = android || iosDrive ? androidDrive : null;

/** MusikeDevicePlugin.java, for this phone's name. */
const DeviceInfo = registerPlugin<{ info(): Promise<{ model?: string }> }>("MusikeDevice");

/** Playlists in step between devices (Firebase, stores/sync.ts): FastMusike on Android and iPhone. */
export const syncBridge: SyncBridge | null =
  android || ios
    ? {
      platform: android ? "android" : "ios",
      read: async () => {
        const lib = await library.getLibrary();
        return { favorites: lib.favorites, playlists: lib.playlists };
      },
      replace: async (favorites, playlists) => {
        const lib = await library.getLibrary();
        await library.importLibrary({ favorites, playlists, history: lib.history }, "replace");
      },
      deviceName: async () => (await DeviceInfo.info().catch(() => ({ model: "" }))).model || (ios ? "iPhone" : "Android"),
    }
    : null;

/** MusikePartyPlugin.java: the app stays awake with the screen off while a party is on. */
const PartyNative = registerPlugin<{
  stay(o: { on: boolean }): Promise<void>;
  unrestricted(): Promise<{ value: boolean }>;
  askUnrestricted(): Promise<void>;
  openSettings(): Promise<void>;
}>("MusikeParty");
export const background: BackgroundBridge | null = android
  ? {
      stay: (on) => PartyNative.stay({ on }),
      unrestricted: async () => (await PartyNative.unrestricted()).value,
      askUnrestricted: () => PartyNative.askUnrestricted(),
      openSettings: () => PartyNative.openSettings(),
    }
  : null;

export const audioBridge = androidAudioBridge();
export const identify = ios ? iosIdentify() : androidIdentify;
/** The native player's log, for Settings > Playback log (Android). */
export const nativeLog: (() => Promise<string[]>) | null = android ? nativePlayerLog : null;
export const audioEngineSetting = android ? { current: audioEngine(), set: setAudioEngine } : null;

export const capabilities = { video: false, engineSettings: false, retryOnError: true };
