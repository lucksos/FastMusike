/**
 * Picking, among search results, the upload that is the song another list names: same title and artist, length
 * within a few seconds, not a live version or a remix unless that's what was named. Shared by the playlist import
 * (web/src/lib/importList.ts) and the "another upload when YouTube blocks one" fallback (server/src/ytdlp.ts and,
 * on Android, web/src/native/streams.ts). No Node or browser APIs: it runs on both.
 */
import type { Track } from "./types.js";

/** A song as another service lists it: what to search for, and what the right result should look like. */
export interface Wanted {
  /** Can be empty when the file gives only the video id (Google Takeout's playlist files). */
  title: string;
  /** All credited artists, as written ("A, B"). Empty when the source didn't say. */
  artist: string;
  album?: string;
  /** Seconds; 0 when unknown. The best clue between the studio track and live, remix or sped-up uploads. */
  duration: number;
  /** The YouTube video itself, when the file names it (Google Takeout, links): imported exactly, nothing searched. */
  videoId?: string;
}

/** Lowercase, without accents. */
const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Spotify-style suffixes that name the same recording: "Song - Remastered 2011", "Song - 2009 Remaster". */
const SAME_RECORDING = / - (\d{4} )?(digital )?remaster(ed)?( \d{4})?( version)?$| - (mono|stereo)( version)?$/i;

const firstArtist = (artist: string) => artist.split(/\s*[,;&]\s*|\s+(?:feat\.?|ft\.?|with|x)\s+/i)[0]?.trim() ?? "";

/** What to type in the search for a song from a file: its title (minus remaster tags) and main artist. */
export function queryOf(w: Wanted): string {
  return `${w.title.replace(SAME_RECORDING, "")} ${firstArtist(w.artist)}`.trim().slice(0, 200);
}

/** Lowercase words without accents. */
const flat = (s: string) => fold(s).replace(/[^a-z0-9]+/g, " ").trim();
/** The bare title: no "(feat. X)", "[Live]" or " - Remastered" for comparing. */
const core = (s: string) => flat(s.replace(/\(.*?\)|\[.*?\]/g, " ").replace(/ - .*$/, ""));

/** Words that make an upload a different recording from the one listed, unless the listed one says so too. */
const OTHER_TAKE =
  /\b(live|ao vivo|en vivo|remix|rmx|cover|karaoke|instrumental|acoustic|acustico|sped up|slowed|reverb|8d|nightcore|mashup|demo|edit)\b/g;

/** How well a search result fits the song the file asked for (higher is better). */
function score(c: Track, w: Wanted): number {
  let s = 0;
  const want = core(w.title);
  const have = core(c.title);
  if (want && have === want) s += 4;
  else if (want.length >= 3 && have.length >= 3 && (have.includes(want) || want.includes(have))) s += 2;
  else {
    const words = want.split(" ").filter((x) => x.length > 1);
    const hits = words.filter((x) => ` ${have} `.includes(` ${x} `)).length;
    s += words.length && hits / words.length >= 0.6 ? 1 : -3;
  }
  if (w.artist) {
    const hay = ` ${flat(`${c.artist} ${c.title}`)} `;
    const artists = w.artist.split(/\s*[,;&]\s*/).map(flat).filter(Boolean);
    s += artists.some((a) => hay.includes(` ${a} `)) ? 2 : -1;
  }
  if (w.duration && c.duration) {
    const d = Math.abs(c.duration - w.duration);
    s += d <= 3 ? 4 : d <= 7 ? 3 : d <= 15 ? 1 : d <= 30 ? -1 : -4;
  }
  const listed = new Set(flat(`${w.title} ${w.album ?? ""}`).match(OTHER_TAKE) ?? []);
  if ((flat(c.title).match(OTHER_TAKE) ?? []).some((x) => !listed.has(x))) s -= 3;
  if (c.kind === "song") s += 1;
  return s;
}

/**
 * Orders search results by how well they fit the listed song, and says whether even the best one is in doubt
 * (another title, another artist, or a length too far off), so it can be checked before saving.
 */
export function rankFor(results: Track[], w: Wanted): { options: Track[]; doubtful: boolean } {
  const scored = results.slice(0, 12).map((track, i) => ({ track, s: score(track, w), i }));
  // Equal scores keep YouTube's order: its first result is usually the canonical one.
  scored.sort((a, b) => b.s - a.s || a.i - b.i);
  const best = scored[0];
  if (!best) return { options: [], doubtful: true };
  const offBy = w.duration && best.track.duration ? Math.abs(best.track.duration - w.duration) : 0;
  const enough = w.duration ? 7 : w.artist ? 5 : 3;
  return { options: scored.map((x) => x.track), doubtful: best.s < enough || offBy > 15 };
}
