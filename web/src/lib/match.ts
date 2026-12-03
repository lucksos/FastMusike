import type { Track } from "./types";

/** Lowercase, without accents: "Ação" and "acao" match. */
export const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Songs whose title, artist or album contain every word typed, in any order. */
export function filterTracks(tracks: Track[], query: string): Track[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return tracks;
  return tracks.filter((t) => {
    const hay = fold(`${t.title} ${t.artist} ${t.album ?? ""}`);
    return words.every((w) => hay.includes(w));
  });
}
