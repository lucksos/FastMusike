import type { Playlist, Track } from "./types";

/**
 * Playlists and favorites kept in step between phones through Google Drive (FastMusike).
 *
 * Not "last copy wins": each phone remembers what the library looked like after its last sync (the base). At the
 * next sync it compares base, its own library and the copy in Drive, keeps what changed on each side and joins
 * both. So a song added on one phone and another removed on the other both survive, and something deleted on one
 * phone isn't brought back by the other. Rules when both sides touched the same thing:
 * - a playlist renamed on both: this phone's name wins (the most recent sync);
 * - a playlist deleted on one phone but changed on the other: it stays (never lose songs on a guess);
 * - with no base yet (the first sync of a phone), nothing is deleted: both libraries are joined, and playlists with
 *   the same name become one.
 * The history (recently played) stays on each phone.
 */

export interface Collections {
  favorites: Track[];
  playlists: Playlist[];
}

/** What a phone's library looked like after its last sync: ids and names only. */
export interface SyncBase {
  favorites: string[];
  playlists: { id: string; name: string; tracks: string[] }[];
}

/** The copy kept in Drive (appDataFolder/fastmusike-sync.json). */
export interface SyncDoc extends Collections {
  format: "fastmusike-sync";
  version: 1;
  /** When it was written (ms) and by which phone. */
  at: number;
  by: string;
}

export const MAX_TRACKS = 5000;

export function baseOf(c: Collections): SyncBase {
  return {
    favorites: c.favorites.map((t) => t.id),
    playlists: c.playlists.map((p) => ({ id: p.id, name: p.name, tracks: p.tracks.map((t) => t.id) })),
  };
}

/** Equal content, whatever the order of the playlists (each phone may list them in its own order). */
export function fingerprint(c: Collections | SyncBase): string {
  const ids = (list: (Track | string)[]) => list.map((t) => (typeof t === "string" ? t : t.id));
  const playlists = c.playlists
    .map((p) => [p.id, p.name, ids(p.tracks as (Track | string)[])] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return JSON.stringify([ids(c.favorites as (Track | string)[]), playlists]);
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Joins one list (a playlist's songs, or the favorites) changed on both sides since `base`. The other phone's order
 * is kept; this phone's removals are applied to it and this phone's additions are put back after the song that came
 * before them here (or at the top). No base: everything from both sides, nothing removed.
 */
export function mergeList(base: string[] | null, local: Track[], remote: Track[]): Track[] {
  const L = local.map((t) => t.id);
  const R = remote.map((t) => t.id);
  if (base && same(L, base)) return remote;
  if (base && same(R, base)) return local;
  const data = new Map<string, Track>();
  for (const t of remote) data.set(t.id, t);
  for (const t of local) data.set(t.id, t);

  const baseSet = new Set(base ?? []);
  const localSet = new Set(L);
  const removedHere = new Set(base ? base.filter((id) => !localSet.has(id)) : []);
  const out = R.filter((id) => !removedHere.has(id));
  const placed = new Set(out);
  L.forEach((id, i) => {
    if (placed.has(id) || (base && baseSet.has(id))) return; // only this phone's additions
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const k = out.indexOf(L[j]!);
      if (k >= 0) {
        at = k + 1;
        break;
      }
    }
    out.splice(at, 0, id);
    placed.add(id);
  });
  return out.map((id) => data.get(id)!).slice(0, MAX_TRACKS);
}

const fold = (s: string) => s.trim().toLocaleLowerCase("pt-BR");

/** Joins this phone's playlists and favorites with the copy in Drive. See the rules at the top. */
export function merge(base: SyncBase | null, local: Collections, remote: Collections | null): Collections {
  if (!remote) return local;
  const baseById = new Map((base?.playlists ?? []).map((p) => [p.id, p]));
  const remoteById = new Map(remote.playlists.map((p) => [p.id, p]));

  // First sync of this phone: a playlist with the same name as one in Drive is that playlist (made on each phone
  // separately, or restored from a backup under another id).
  const taken = new Set(local.playlists.map((p) => p.id));
  const localPlaylists = base
    ? local.playlists
    : local.playlists.map((p) => {
        if (remoteById.has(p.id)) return p;
        const twin = remote.playlists.find((r) => fold(r.name) === fold(p.name) && !taken.has(r.id));
        if (!twin) return p;
        taken.add(twin.id);
        return { ...p, id: twin.id };
      });
  const localById = new Map(localPlaylists.map((p) => [p.id, p]));

  const changedSince = (p: Playlist, b: SyncBase["playlists"][number]) => p.name !== b.name || !same(p.tracks.map((t) => t.id), b.tracks);

  const result: Playlist[] = [];
  const seen = new Set<string>();
  const keep = (p: Playlist) => {
    if (seen.has(p.id)) return;
    seen.add(p.id);
    result.push(p);
  };

  // New playlists from the other phone go on top, as a playlist made here would.
  for (const r of remote.playlists) {
    if (!localById.has(r.id) && !baseById.has(r.id)) keep(r);
  }
  for (const l of localPlaylists) {
    const r = remoteById.get(l.id);
    const b = baseById.get(l.id);
    if (r) {
      const tracks = mergeList(b?.tracks ?? null, l.tracks, r.tracks);
      const name = b && l.name === b.name ? r.name : l.name;
      const changed = name !== l.name || !same(tracks.map((t) => t.id), l.tracks.map((t) => t.id));
      keep({
        ...l,
        name,
        tracks,
        createdAt: Math.min(l.createdAt, r.createdAt),
        updatedAt: changed ? Math.max(l.updatedAt, r.updatedAt, Date.now()) : Math.max(l.updatedAt, r.updatedAt),
      });
    } else if (!b || changedSince(l, b)) {
      keep(l); // new here, or deleted on the other phone after being changed here: kept
    }
    // else: deleted on the other phone, untouched here: gone
  }
  for (const r of remote.playlists) {
    if (seen.has(r.id) || localById.has(r.id)) continue;
    const b = baseById.get(r.id);
    if (b && changedSince(r, b)) keep(r); // deleted here, but changed on the other phone since: kept
  }

  return { favorites: mergeList(base?.favorites ?? null, local.favorites, remote.favorites), playlists: result };
}

/** How much a merge takes away from this phone: worth a safety backup first when it isn't nothing. */
export function removals(before: Collections, after: Collections): number {
  const kept = new Map(after.playlists.map((p) => [p.id, new Set(p.tracks.map((t) => t.id))]));
  let n = 0;
  for (const p of before.playlists) {
    const now = kept.get(p.id);
    n += now ? p.tracks.filter((t) => !now.has(t.id)).length : Math.max(1, p.tracks.length);
  }
  const favorites = new Set(after.favorites.map((t) => t.id));
  return n + before.favorites.filter((t) => !favorites.has(t.id)).length;
}
