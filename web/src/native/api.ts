import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { msg, tr, type MsgKey } from "../../../server/src/i18n";
import * as library from "../../../server/src/library";
import { HttpError, VIDEO_ID } from "../../../server/src/types";
import { getLang, getT } from "../i18n";
import { ApiError, type MusikeApi, type SystemInfo } from "../lib/apiTypes";
import "./android";
import { media } from "./media";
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

const tracks = (list: unknown[]) => list.slice(0, 500).map(library.sanitizeTrack);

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
  videoFor: (t) => call(async () => (await yt()).findVideoFor(t.id, t.title, t.artist, t.duration)),
  prepare: (id, signal) =>
    call(async () => {
      if (!VIDEO_ID.test(id)) throw fail(400, "invalidVideoId");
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
export const streamSource = (id: string): Promise<string> =>
  yt()
    .then((y) => y.resolveAudio(id))
    .then((r) => r.url);

export async function explainStreamError(url: string): Promise<{ message: string }> {
  (await yt()).forgetUrl(url);
  return { message: navigator.onLine ? getT().player.streamFailed : getT().player.offline };
}

/** Backups are shared through Android's share sheet (save to Files, Drive, send to the computer…). */
export async function saveFile(name: string, text: string) {
  const { uri } = await Filesystem.writeFile({ path: name, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 });
  await Share.share({ title: name, files: [uri] });
}

export const systemMedia = media;

export { updater } from "./updater";

export const capabilities = { video: false, engineSettings: false, retryOnError: true };
