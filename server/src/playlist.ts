import type { Lang } from "./i18n.js";
import { msg } from "./i18n.js";
import { text, toTrack, withClient } from "./search.js";
import type { Track } from "./types.js";
import { HttpError, VIDEO_ID } from "./types.js";

/** A YouTube / YouTube Music playlist id ("PL…", "OLAK5uy_…", "RDCLAK…"), optionally with YouTube Music's "VL" prefix. */
export const PLAYLIST_ID = /^[A-Za-z0-9_-]{12,80}$/;

/** A playlist read for importing: every song, in order. */
export interface PlaylistPage {
  id: string;
  title: string;
  tracks: Track[];
}

/** Big enough for any real playlist, small enough that a runaway "mix" can't read forever. */
const MAX_TRACKS = 5000;
const MAX_PAGES = 60;

function collect(into: Track[], seen: Set<string>, items: unknown, kind: Track["kind"]) {
  for (const item of Array.isArray(items) ? items : []) {
    // Newer YouTube pages list "lockups" instead of playlist videos: same data, other names.
    const node =
      (item as any)?.type === "LockupView"
        ? { id: (item as any).content_id, title: (item as any).metadata?.title, duration: undefined, thumbnails: [] }
        : item;
    const track = toTrack(node, kind);
    if (track && !seen.has(track.id) && into.length < MAX_TRACKS) {
      seen.add(track.id);
      into.push(track);
    }
  }
}

/** Reads a YouTube Music playlist page by page. Null when YouTube Music doesn't know it (or it has no songs). */
async function fromMusic(id: string, lang: Lang): Promise<PlaylistPage | null> {
  let page: any = await withClient((yt) => yt.music.getPlaylist(id), lang);
  const title = text(page.header?.title);
  const tracks: Track[] = [];
  const seen = new Set<string>();
  collect(tracks, seen, page.contents ?? [], "song");
  for (let n = 0; n < MAX_PAGES && tracks.length < MAX_TRACKS; n++) {
    let more = false;
    try {
      more = page.has_continuation;
    } catch {
      more = false;
    }
    if (!more) break;
    page = await page.getContinuation();
    const before = tracks.length;
    collect(tracks, seen, page.contents ?? page.items ?? [], "song");
    if (tracks.length === before) break;
  }
  return tracks.length ? { id, title, tracks } : null;
}

/** The same through plain YouTube, for playlists YouTube Music won't open (some user playlists of videos). */
async function fromYouTube(id: string, lang: Lang): Promise<PlaylistPage | null> {
  let page: any = await withClient((yt) => yt.getPlaylist(id), lang);
  const title = text(page.info?.title);
  const tracks: Track[] = [];
  const seen = new Set<string>();
  collect(tracks, seen, page.items ?? page.videos ?? [], "video");
  for (let n = 0; n < MAX_PAGES && tracks.length < MAX_TRACKS && page.has_continuation; n++) {
    page = await page.getContinuation();
    const before = tracks.length;
    collect(tracks, seen, page.items ?? page.videos ?? [], "video");
    if (tracks.length === before) break;
  }
  return tracks.length ? { id, title, tracks } : null;
}

/**
 * Every song of a public (or unlisted) YouTube / YouTube Music playlist, for importing it as a Musike playlist.
 * Private lists, "Liked music" included, need a signed-in account and can't be read.
 */
export async function playlist(rawId: string, lang: Lang): Promise<PlaylistPage> {
  const id = rawId.replace(/^VL/, "");
  if (/^(LM|LL|WL)$/.test(id)) throw new HttpError(403, msg("privatePlaylist"));
  if (!PLAYLIST_ID.test(id)) throw new HttpError(400, msg("invalidPlaylist"));
  const found = (await fromMusic(id, lang).catch(() => null)) ?? (await fromYouTube(id, lang).catch(() => null));
  if (!found) throw new HttpError(404, msg("playlistUnavailable"));
  return found;
}

/**
 * One song by its video id, as YouTube Music shows it (title, artists, album, length, square cover): for imports
 * that list only ids, like the playlist files of Google Takeout. Null when the video is gone or unavailable.
 * Uses the "up next" panel (one request, no player and no bot check), whose first item is the song itself.
 */
export async function trackInfo(id: string, lang: Lang): Promise<Track | null> {
  if (!VIDEO_ID.test(id)) throw new HttpError(400, msg("invalidVideoId"));
  let panel: any;
  try {
    panel = await withClient((yt) => yt.music.getUpNext(id, false), lang);
  } catch (e) {
    // youtubei.js says so when YouTube has no queue for the id: a removed or private video.
    if (/queue was empty|invalid|not found/i.test((e as Error)?.message ?? "")) return null;
    throw e;
  }
  const items: any[] = Array.isArray(panel?.contents) ? panel.contents : [];
  const item = items.find((i) => (i?.video_id ?? i?.id) === id);
  return item ? toTrack(item, "song") : null;
}
