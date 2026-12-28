import type { Messages } from "../i18n";
import { paths } from "../lib/routes";
import type { Playlist } from "../lib/types";

/** Where the queue came from: what "Playing from" shows in the player and on top of the queue. */
export type BaseSource =
  | { kind: "playlist" | "album" | "artist" | "genre"; id: string; name: string }
  | { kind: "favorites" | "history" | "offline" }
  | { kind: "search"; query: string; type: "song" | "video" }
  /** A radio started by hand from a song. */
  | { kind: "radio"; title: string };

export type PlaySource =
  | BaseSource
  /** The queue ended and similar songs were added to it (`songs`, their ids): the songs before them still come from `before`. */
  | { kind: "autoRadio"; title: string; songs: string[]; before: BaseSource | null };

/** The source after the automatic radio added songs to the queue. */
export function withRadio(current: PlaySource | null, title: string, songs: string[]): PlaySource {
  const again = current?.kind === "autoRadio" ? current : null;
  return {
    kind: "autoRadio",
    title,
    songs: [...(again?.songs ?? []), ...songs],
    before: again ? again.before : (current as BaseSource | null),
  };
}

/** The line shown while `trackId` plays, and the page it opens (null: nowhere to go). Null when the origin isn't known. */
export function describeSource(
  source: PlaySource | null,
  trackId: string | undefined,
  playlists: Playlist[],
  t: Messages,
): { text: string; to: string | null } | null {
  if (!source) return null;
  const from = t.nowPlaying.from;
  switch (source.kind) {
    case "autoRadio":
      return trackId && source.songs.includes(trackId)
        ? { text: from.radio(source.title), to: null }
        : describeSource(source.before, trackId, playlists, t);
    case "radio":
      return { text: from.radio(source.title), to: null };
    case "playlist": {
      // Its current name (it may have been renamed since); a deleted one keeps the name it had, with nothing to open.
      const now = playlists.find((p) => p.id === source.id);
      return { text: from.list(now?.name ?? source.name), to: now ? paths.playlist(source.id) : null };
    }
    case "favorites":
      return { text: from.list(t.nav.favorites), to: paths.favorites };
    case "history":
      return { text: from.list(t.nav.recentlyPlayed), to: paths.history };
    case "offline":
      return { text: from.list(t.offline.library), to: paths.offline };
    case "album":
      return { text: from.album(source.name), to: paths.album(source.id) };
    case "artist":
      return { text: from.artist(source.name), to: paths.artist(source.id) };
    case "genre":
      return { text: from.genre(source.name), to: `${paths.genre(source.id)}?view=songs` };
    case "search": {
      const query = new URLSearchParams({ q: source.query });
      if (source.type === "video") query.set("type", "videos");
      return { text: from.search(source.query), to: `${paths.search}?${query}` };
    }
    default:
      return null; // written by a newer version on another device
  }
}
