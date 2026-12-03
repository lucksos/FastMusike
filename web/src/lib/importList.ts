import { fold } from "./match";
import type { Track } from "./types";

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

/** A file that can't be imported as it is, with the reason to show. */
export class ImportFileError extends Error {
  constructor(readonly kind: "takeoutIndex") {
    super(kind);
  }
}

/** What an imported file brought: the songs, and a name for the playlist they came from. */
export interface ImportedFile {
  name: string;
  items: Wanted[];
}

/** Enough for any real playlist; a file bigger than this is cut, not refused. */
export const MAX_IMPORT = 5000;

// ── Playlist links ────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The playlist id in a YouTube or YouTube Music link: "…/playlist?list=PL…", "…/watch?v=…&list=PL…",
 * "music.youtube.com/browse/VLPL…". Null for anything else, including the automatic "Mix" of a single video.
 */
export function playlistIdFromUrl(text: string): string | null {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return null;
  }
  if (!/(^|\.)youtube\.com$|^youtu\.be$/.test(url.hostname)) return null;
  const browse = /^\/browse\/VL([\w-]+)/.exec(url.pathname)?.[1];
  const id = url.searchParams.get("list") ?? browse;
  if (!id || !/^[\w-]{12,80}$/.test(id)) return null;
  // "RD" + a video id is YouTube's endless radio for that video, not a list someone made (editorial "RDCLAK…" are).
  if (/^RD/.test(id) && !/^RDCLAK/.test(id)) return null;
  return id;
}

// ── Files: CSV / TSV (Exportify, TuneMyMusic, Soundiiz…), M3U and plain text ─────────────────────────────────────

/** RFC 4180 rows: quoted fields may hold the separator, line breaks and doubled quotes. */
function parseDelimited(text: string, sep: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === sep) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((f) => f.trim())) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim())) rows.push(row);
  return rows;
}

/** The separator the first line uses most, outside quotes: "," (most tools), ";" (Excel in Portuguese) or tab. */
function guessSeparator(text: string): string {
  const line = text.split(/\r?\n/, 1)[0] ?? "";
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  for (const c of line) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && c in counts) counts[c]!++;
  }
  const [best, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]!;
  return n > 0 ? best : ",";
}

/** "Duration (ms)" → 215000 is ms; "3:35" or "215" is seconds. */
function seconds(value: string, header: string): number {
  const v = value.trim();
  if (!v) return 0;
  if (/^\d{1,2}(:\d{1,2}){1,2}$/.test(v)) return v.split(":").reduce((acc, part) => acc * 60 + Number(part), 0);
  const n = Number(v.replace(",", "."));
  if (!Number.isFinite(n) || n <= 0) return 0;
  return /\bms\b|milli/.test(header) || n > 10_000 ? Math.round(n / 1000) : Math.round(n);
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/** "dQw4w9WgXcQ", or the id inside a YouTube / YouTube Music link to one video. */
export function videoIdOf(cell: string): string | null {
  const v = cell.trim();
  if (VIDEO_ID.test(v)) return v;
  if (!/youtu\.?be/.test(v)) return null;
  try {
    const url = new URL(v);
    const id = url.hostname === "youtu.be" ? url.pathname.slice(1, 12) : url.searchParams.get("v");
    return id && VIDEO_ID.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** The column most of whose cells are video ids or video links: Google Takeout's "Video ID" (in any language). */
function videoColumn(data: string[][]): number {
  const sample = data.slice(0, 50);
  const width = Math.max(0, ...sample.map((r) => r.length));
  for (let i = 0; i < width; i++) {
    const cells = sample.map((r) => (r[i] ?? "").trim()).filter(Boolean);
    // Short words ("Queen", "Intro") can look like ids by accident: most of the column has to.
    if (cells.length && cells.filter((c) => videoIdOf(c)).length >= cells.length * 0.8) return i;
  }
  return -1;
}

/** Takeout's "playlists.csv" lists the playlists themselves (their ids), not songs. */
const isPlaylistIndex = (data: string[][]) => {
  const cells = data.slice(0, 20).map((r) => (r[0] ?? "").trim()).filter(Boolean);
  return cells.length > 0 && cells.every((c) => /^(PL|OLAK5uy_|RDCLAK|LM$|LL$|WL$)[\w-]*$/.test(c));
};

/**
 * Which column holds what, from the header row (in English or Portuguese, as Takeout writes it in the account's
 * language). Ids and links ("Track URI", "Spotify - id") are never the title.
 */
function columns(header: string[]) {
  const h = header.map((x) => fold(x).replace(/[^a-z0-9()]+/g, " ").trim());
  const skip = (x: string) => /\b(uri|url|id|ids|link|isrc|image|popularity|date|added|genres?|label|timestamp|data)\b/.test(x);
  const find = (exclude: RegExp | null, ...tests: RegExp[]) => {
    for (const test of tests) {
      const i = h.findIndex((x) => !skip(x) && !(exclude && exclude.test(x)) && test.test(x));
      if (i >= 0) return i;
    }
    return -1;
  };
  // Takeout puts each artist in a column of its own ("Artist Name 1", "Artist Name 2"…): read them all.
  const artists = h.flatMap((x, i) => (!skip(x) && /\bartist/.test(x) && !/\balbum\b/.test(x) ? [i] : []));
  return {
    title: find(
      /\b(album|artist|artista|playlist)\b/,
      /^(track|song)( name| title)?$/,
      /^(title|name|titulo|nome|musica|faixa)$/,
      /\b(track|song) (name|title)\b/,
      /\b(title|titulo)\b/,
    ),
    artists,
    album: find(/\bartist/, /^album( name| title)?$/, /\b(album|disco)\b/),
    duration: find(null, /\b(duration|length|duracao|tempo)\b/, /^time$/),
    playlist: find(null, /\bplaylist\b/),
  };
}

function fromTable(rows: string[][], fallbackName: string): ImportedFile {
  let [header = [], ...data] = rows;
  if (isPlaylistIndex(data)) throw new ImportFileError("takeoutIndex");
  const col = columns(header);
  const video = videoColumn(data);
  // No header at all, just ids or links: the first line is a song too.
  if (video >= 0 && videoIdOf(header[video] ?? "")) data = rows;
  const cell = (row: string[], i: number) => (i >= 0 ? (row[i] ?? "").trim() : "");
  // Neither titles nor ids: a headerless list. Each row's cells together are what to search for.
  if (col.title < 0 && video < 0) {
    return {
      name: fallbackName,
      items: rows.map((r) => ({ title: r.map((c) => c.trim()).filter(Boolean).join(" "), artist: "", duration: 0 })).filter((w) => w.title),
    };
  }
  const durationHeader = col.duration >= 0 ? fold(header[col.duration] ?? "") : "";
  const items = data
    .map(
      (r): Wanted => ({
        title: cell(r, col.title),
        artist: col.artists.map((i) => cell(r, i)).filter(Boolean).join(", "),
        album: cell(r, col.album) || undefined,
        duration: col.duration >= 0 ? seconds(cell(r, col.duration), durationHeader) : 0,
        videoId: videoIdOf(cell(r, video)) ?? undefined,
      }),
    )
    .filter((w) => w.title || w.videoId);
  const listName = data.map((r) => cell(r, col.playlist)).find(Boolean);
  return { name: listName || fallbackName, items };
}

/** #EXTINF:215,Artist - Title */
function fromM3u(text: string, fallbackName: string): ImportedFile {
  const items: Wanted[] = [];
  let name = fallbackName;
  for (const line of text.split(/\r?\n/)) {
    const playlist = /^#PLAYLIST:(.+)/.exec(line);
    if (playlist) name = playlist[1]!.trim();
    // The entry's location: a YouTube link names the song exactly.
    const last = items[items.length - 1];
    if (!line.startsWith("#") && last && !last.videoId) last.videoId = videoIdOf(line) ?? undefined;
    const info = /^#EXTINF:(-?\d+)[^,]*,(.*)$/.exec(line);
    if (!info) continue;
    const [, secs, label = ""] = info;
    const dash = label.indexOf(" - ");
    items.push(
      dash > 0
        ? { artist: label.slice(0, dash).trim(), title: label.slice(dash + 3).trim(), duration: Math.max(0, Number(secs)) }
        : { title: label.trim(), artist: "", duration: Math.max(0, Number(secs)) },
    );
  }
  return { name, items: items.filter((w) => w.title || w.videoId) };
}

/**
 * Reads a playlist exported by another service or tool. Understands CSV/TSV with a header row (Exportify for
 * Spotify, TuneMyMusic, Soundiiz, playlist converters, a spreadsheet, Google Takeout's YouTube Music files), M3U
 * with song info, and plain text with one song (or one YouTube link) per line.
 * Throws ImportFileError for files that list something else (Takeout's index of playlists).
 */
export function parseImportFile(fileName: string, raw: string): ImportedFile {
  const text = raw.replace(/^﻿/, "");
  // Takeout names each playlist's file "<playlist>-videos.csv".
  const base = fileName.replace(/\.[^.]+$/, "").replace(/-videos$/i, "").replace(/[_]+/g, " ").trim();
  let result: ImportedFile;
  if (/^#EXTM3U/.test(text) || /\.m3u8?$/i.test(fileName)) result = fromM3u(text, base);
  else if (/\.(csv|tsv)$/i.test(fileName) || /[,;\t]/.test(text.split(/\r?\n/, 1)[0] ?? "")) {
    result = fromTable(parseDelimited(text, guessSeparator(text)), base);
  } else {
    result = {
      name: base,
      items: text
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
        .map((line): Wanted => {
          const videoId = videoIdOf(line);
          return videoId ? { title: "", artist: "", duration: 0, videoId } : { title: line, artist: "", duration: 0 };
        }),
    };
  }
  return { name: result.name.slice(0, 80), items: result.items.slice(0, MAX_IMPORT) };
}

// ── Matching ──────────────────────────────────────────────────────────────────────────────────────────────────────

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
