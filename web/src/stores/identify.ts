import { create } from "zustand";
import { getT } from "../i18n";
import {
  api,
  identify,
  type IdentifiedSong,
  type IdentifyState,
} from "../lib/api";
import { onIdentifyShortcut } from "../lib/fastDesktop";
import type { Track } from "../lib/types";
import { usePlayer } from "../player/player";
import { toast, useUi } from "./ui";

/**
 * "Identify song" (FastMusike on Android; `identify` is null elsewhere and nothing here runs): the in-app listening
 * sheet, the history of songs identified (also those from the Quick Settings card), and turning a song Shazam
 * named into a YouTube Music track to play or save.
 */
interface IdentifyStore {
  available: boolean;
  sheetOpen: boolean;
  status: IdentifyState | "idle";
  result: IdentifiedSong | null;
  history: IdentifiedSong[];
  /** The song being looked up on YouTube Music right now (title|artist). */
  resolving: string | null;
  /** Set when a notification asked to show the Identified list; App navigates and clears it. */
  openList: boolean;
  init: () => void;
  start: () => Promise<void>;
  cancel: () => void;
  close: () => void;
  play: (song: IdentifiedSong) => Promise<void>;
  save: (song: IdentifiedSong) => Promise<void>;
  remove: (song: IdentifiedSong) => void;
  clear: () => void;
  /** Adds songs from a backup (skipping ones already listed). */
  merge: (songs: IdentifiedSong[]) => void;
}

const KEY = "musike:identified";
const LIMIT = 300;

function readHistory(): IdentifiedSong[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    return Array.isArray(v)
      ? (v as IdentifiedSong[]).filter((s) => s && typeof s.title === "string")
      : [];
  } catch {
    return [];
  }
}

const same = (a: IdentifiedSong, b: IdentifiedSong) =>
  a.title === b.title && a.artist === b.artist && a.at === b.at;
const songKey = (s: { title: string; artist: string }) =>
  `${s.title}|${s.artist}`;

/** The YouTube Music song for a title and artist: the first song result for both together. */
async function findTrack(song: {
  title: string;
  artist: string;
}): Promise<Track | null> {
  const results = await api.search(`${song.title} ${song.artist}`, "song");
  return results[0] ?? null;
}

let started = false;

export const useIdentify = create<IdentifyStore>((set, get) => {
  const persist = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(get().history));
    } catch {
      /* private mode */
    }
  };

  /** Moves the songs the native side found into the history. */
  const collect = async () => {
    if (!identify) return [];
    const found = await identify.pending().catch(() => [] as IdentifiedSong[]);
    if (found.length) {
      set((s) => ({
        history: [...found.sort((a, b) => b.at - a.at), ...s.history].slice(
          0,
          LIMIT,
        ),
      }));
      persist();
    }
    return found;
  };

  const withTrack = async (
    song: { title: string; artist: string },
    then: (t: Track) => void,
  ) => {
    set({ resolving: songKey(song) });
    try {
      const track = await findTrack(song);
      if (track) then(track);
      else toast(getT().identify.notOnYoutube(song.title), "error");
    } catch (e) {
      toast(
        (e as Error).message || getT().identify.notOnYoutube(song.title),
        "error",
      );
    } finally {
      set({ resolving: null });
    }
  };

  return {
    available: !!identify,
    sheetOpen: false,
    status: "idle",
    result: null,
    history: readHistory(),
    resolving: null,
    openList: false,

    init: () => {
      if (!identify || started) return;
      started = true;
      identify.onState((state, match) => {
        if (!get().sheetOpen) {
          // Listening started from the Quick Settings card: just collect what it finds.
          if (state === "matched") void collect();
          return;
        }
        set({ status: state, ...(match ? { result: match } : {}) });
        if (state === "matched") void collect();
      });
      identify.onAction(({ action, title, artist }) => {
        void collect();
        if (action === "play")
          void get().play({ title, artist, at: Date.now() });
        else if (action === "save")
          void get().save({ title, artist, at: Date.now() });
        else set({ openList: true });
      });
      void collect();
      // Windows: Ctrl+Alt+I anywhere brings the app forward and starts listening.
      onIdentifyShortcut(() => {
        if (get().status !== "listening" && get().status !== "trying") void get().start();
      });
      // Songs found from the Quick Settings card while the app was in the background.
      document.addEventListener(
        "visibilitychange",
        () => document.visibilityState === "visible" && void collect(),
      );
    },

    start: async () => {
      if (!identify) return;
      set({ sheetOpen: true, status: "listening", result: null });
      try {
        await identify.start();
      } catch (e) {
        set({
          status:
            (e as { code?: string }).code === "permission"
              ? "permission"
              : "error",
        });
      }
    },

    cancel: () => {
      void identify?.cancel();
      set({ sheetOpen: false, status: "idle" });
    },

    close: () => {
      if (get().status === "listening" || get().status === "trying")
        void identify?.cancel();
      set({ sheetOpen: false, status: "idle" });
    },

    play: (song) =>
      withTrack(song, (track) => {
        set({ sheetOpen: false });
        usePlayer.getState().playList([track], 0);
      }),

    save: (song) =>
      withTrack(song, (track) => {
        set({ sheetOpen: false });
        useUi.getState().openAddToPlaylist([track]);
      }),

    remove: (song) => {
      set((s) => ({ history: s.history.filter((x) => !same(x, song)) }));
      persist();
    },

    clear: () => {
      set({ history: [] });
      persist();
    },

    merge: (songs) => {
      const have = get().history;
      const fresh = songs.filter(
        (s) =>
          s && typeof s.title === "string" && !have.some((h) => same(h, s)),
      );
      if (!fresh.length) return;
      set({
        history: [...have, ...fresh]
          .sort((a, b) => b.at - a.at)
          .slice(0, LIMIT),
      });
      persist();
    },
  };
});

export { songKey };
