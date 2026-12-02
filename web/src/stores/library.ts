import { create } from "zustand";
import { getT } from "../i18n";
import { api } from "../lib/api";
import type { Library, Playlist, Track } from "../lib/types";
import { toast } from "./ui";

interface LibraryState extends Library {
  status: "idle" | "loading" | "ready" | "error";
  load: () => Promise<void>;
  isFavorite: (id: string) => boolean;
  toggleFavorite: (t: Track) => Promise<void>;
  addFavorites: (tracks: Track[]) => Promise<void>;
  recordPlay: (t: Track) => void;
  createPlaylist: (name: string, tracks?: Track[]) => Promise<Playlist | null>;
  renamePlaylist: (id: string, name: string) => Promise<void>;
  deletePlaylist: (id: string) => Promise<void>;
  addToPlaylist: (id: string, t: Track | Track[]) => Promise<void>;
  removeFromPlaylist: (id: string, trackId: string) => Promise<void>;
  /** Puts one track in and out of several lists at once (the "Save in" sheet), with a single message at the end. */
  setMembership: (track: Track, changes: { favorite?: boolean; add: string[]; remove: string[] }) => Promise<void>;
}

/** Favourite ids as a Set, built once per change of the list: each track row asks "is this a favourite?" on every
 *  library update, and a linear search per row adds up on long lists and slow phones. */
const favoriteSets = new WeakMap<Track[], Set<string>>();
export function favoriteIds(favorites: Track[]): Set<string> {
  let ids = favoriteSets.get(favorites);
  if (!ids) {
    ids = new Set(favorites.map((t) => t.id));
    favoriteSets.set(favorites, ids);
  }
  return ids;
}

const replacePlaylist = (list: Playlist[], p: Playlist) => list.map((x) => (x.id === p.id ? p : x));

export const useLibrary = create<LibraryState>((set, get) => ({
  favorites: [],
  playlists: [],
  history: [],
  status: "idle",

  load: async () => {
    set({ status: "loading" });
    try {
      const lib = await api.library();
      set({ ...lib, status: "ready" });
    } catch {
      set({ status: "error" });
    }
  },

  isFavorite: (id) => favoriteIds(get().favorites).has(id),

  toggleFavorite: async (track) => {
    const prev = get().favorites;
    const on = !prev.some((t) => t.id === track.id);
    // Optimistic: the heart responds instantly, then reconciles with the server.
    set({ favorites: on ? [track, ...prev] : prev.filter((t) => t.id !== track.id) });
    try {
      const { favorites } = on ? await api.addFavorite(track) : await api.removeFavorite(track.id);
      set({ favorites });
      toast(on ? getT().toasts.addedFavorite : getT().toasts.removedFavorite);
    } catch (e) {
      set({ favorites: prev });
      toast((e as Error).message, "error");
    }
  },

  addFavorites: async (tracks) => {
    const prev = get().favorites;
    const fresh = tracks.filter((t) => !prev.some((f) => f.id === t.id));
    if (!fresh.length) return toast(getT().toasts.allAlreadyFavorites);
    set({ favorites: [...fresh, ...prev] });
    try {
      const { favorites } = await api.addFavorites(fresh);
      set({ favorites });
      toast(fresh.length === 1 ? getT().toasts.addedFavorite : getT().toasts.addedFavorites(fresh.length));
    } catch (e) {
      set({ favorites: prev });
      toast((e as Error).message, "error");
    }
  },

  recordPlay: (track) => {
    set((s) => ({ history: [track, ...s.history.filter((t) => t.id !== track.id)].slice(0, 60) }));
    api.pushHistory(track).catch(() => {});
  },

  createPlaylist: async (name, tracks = []) => {
    try {
      const p = await api.createPlaylist(name, tracks);
      set((s) => ({ playlists: [p, ...s.playlists] }));
      toast(getT().toasts.playlistCreated(p.name));
      return p;
    } catch (e) {
      toast((e as Error).message, "error");
      return null;
    }
  },

  renamePlaylist: async (id, name) => {
    try {
      const p = await api.renamePlaylist(id, name);
      set((s) => ({ playlists: replacePlaylist(s.playlists, p) }));
    } catch (e) {
      toast((e as Error).message, "error");
    }
  },

  deletePlaylist: async (id) => {
    const prev = get().playlists;
    set({ playlists: prev.filter((p) => p.id !== id) });
    try {
      await api.deletePlaylist(id);
      toast(getT().toasts.playlistDeleted);
    } catch (e) {
      set({ playlists: prev });
      toast((e as Error).message, "error");
    }
  },

  addToPlaylist: async (id, tracks) => {
    try {
      const before = get().playlists.find((p) => p.id === id)?.tracks.length ?? 0;
      const p = await api.addToPlaylist(id, tracks);
      set((s) => ({ playlists: replacePlaylist(s.playlists, p) }));
      const added = p.tracks.length - before;
      const t = getT();
      if (!Array.isArray(tracks) || added === 1) toast(t.toasts.addedTo(p.name));
      else toast(added ? t.toasts.addedManyTo(added, p.name) : t.toasts.allAlreadyIn(p.name));
    } catch (e) {
      toast((e as Error).message, "error");
    }
  },

  setMembership: async (track, { favorite, add, remove }) => {
    let added = 0;
    let removed = 0;
    let failed = false;
    if (favorite !== undefined && favorite !== favoriteIds(get().favorites).has(track.id)) {
      const prev = get().favorites;
      set({ favorites: favorite ? [track, ...prev] : prev.filter((t) => t.id !== track.id) });
      try {
        const { favorites } = favorite ? await api.addFavorite(track) : await api.removeFavorite(track.id);
        set({ favorites });
        if (favorite) added++;
        else removed++;
      } catch {
        set({ favorites: prev });
        failed = true;
      }
    }
    for (const id of add) {
      try {
        const p = await api.addToPlaylist(id, track);
        set((s) => ({ playlists: replacePlaylist(s.playlists, p) }));
        added++;
      } catch {
        failed = true;
      }
    }
    for (const id of remove) {
      const prev = get().playlists;
      set({ playlists: prev.map((p) => (p.id === id ? { ...p, tracks: p.tracks.filter((t) => t.id !== track.id) } : p)) });
      try {
        const p = await api.removeFromPlaylist(id, track.id);
        set((s) => ({ playlists: replacePlaylist(s.playlists, p) }));
        removed++;
      } catch {
        set({ playlists: prev });
        failed = true;
      }
    }
    const t = getT();
    if (failed) toast(t.toasts.membershipFailed, "error");
    else if (added || removed) toast(t.toasts.membership(added, removed));
  },

  removeFromPlaylist: async (id, trackId) => {
    const prev = get().playlists;
    set({
      playlists: prev.map((p) => (p.id === id ? { ...p, tracks: p.tracks.filter((t) => t.id !== trackId) } : p)),
    });
    try {
      const p = await api.removeFromPlaylist(id, trackId);
      set((s) => ({ playlists: replacePlaylist(s.playlists, p) }));
    } catch (e) {
      set({ playlists: prev });
      toast((e as Error).message, "error");
    }
  },
}));
