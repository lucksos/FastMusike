import { create } from "zustand";
import { getT } from "../i18n";
import { offline, type OfflineEntry, type OfflineVolume } from "../lib/api";
import type { Track } from "../lib/types";
import { toast } from "./ui";

/**
 * Songs kept on the phone for offline listening (FastMusike on Android; `offline` is null elsewhere and nothing here
 * runs). Downloads go one at a time, in order; the queue survives closing the app.
 */
interface OfflineState {
  available: boolean;
  ready: boolean;
  entries: Record<string, OfflineEntry>;
  queue: Track[];
  /** The song downloading right now. */
  current: Track | null;
  /** Preferred storage for new downloads: 0 = internal, 1+ = SD card. */
  volume: number;
  volumes: OfflineVolume[];
  /** Moving every song to another storage. */
  moving: { done: number; total: number } | null;

  init: () => Promise<void>;
  refreshVolumes: () => Promise<void>;
  download: (tracks: Track[]) => void;
  remove: (ids: string[]) => Promise<void>;
  cancelAll: () => void;
  setVolume: (volume: number) => Promise<void>;
}

/** Progress of the current download, apart so that track rows don't re-check their selectors on every tick. */
export const useOfflineProgress = create<{ fraction: number }>(() => ({ fraction: 0 }));

const QUEUE_KEY = "musike:offline-queue";
const VOLUME_KEY = "musike:offline-volume";

function store(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode */
  }
}

function read<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}

let pumping = false;
let failures = 0;

export const useOffline = create<OfflineState>((set, get) => {
  const saveQueue = () => store(QUEUE_KEY, get().queue);

  async function pump() {
    if (!offline || pumping) return;
    pumping = true;
    let done = 0;
    try {
      while (get().queue.length) {
        const [track, ...rest] = get().queue;
        set({ current: track!, queue: rest });
        useOfflineProgress.setState({ fraction: 0 });
        try {
          const entry = await offline.download(track!, get().volume, (fraction) => useOfflineProgress.setState({ fraction }));
          set((s) => ({ entries: { ...s.entries, [entry.track.id]: entry } }));
          done++;
        } catch (e) {
          if ((e as { code?: string }).code !== "cancelled") failures++;
        } finally {
          set({ current: null });
          saveQueue();
        }
      }
    } finally {
      pumping = false;
    }
    const t = getT();
    if (failures) toast(t.offline.someFailed(failures), "error");
    else if (done > 1) toast(t.offline.allDone(done));
    failures = 0;
    void get().refreshVolumes();
  }

  return {
    available: !!offline,
    ready: false,
    entries: {},
    queue: [],
    current: null,
    volume: read(VOLUME_KEY, 0),
    volumes: [],
    moving: null,

    init: async () => {
      if (!offline || get().ready) return;
      try {
        const list = await offline.load();
        set({ entries: Object.fromEntries(list.map((e) => [e.track.id, e])), ready: true });
      } catch {
        set({ ready: true });
      }
      await get().refreshVolumes();
      const pending = read<Track[]>(QUEUE_KEY, []).filter((t) => t && typeof t.id === "string" && !get().entries[t.id]);
      if (pending.length) {
        set({ queue: pending });
        void pump();
      }
    },

    refreshVolumes: async () => {
      if (!offline) return;
      try {
        const volumes = await offline.volumes();
        set({ volumes });
        // The SD card chosen before is gone: new downloads go to the internal storage meanwhile.
        if (!volumes.some((v) => v.index === get().volume)) set({ volume: 0 });
      } catch {
        /* keep what we had */
      }
    },

    download: (tracks) => {
      if (!offline) return;
      const s = get();
      const busy = new Set([...s.queue.map((t) => t.id), s.current?.id]);
      const fresh = tracks.filter((t, i) => !s.entries[t.id] && !busy.has(t.id) && tracks.findIndex((x) => x.id === t.id) === i);
      if (!fresh.length) {
        toast(getT().offline.alreadyAll);
        return;
      }
      set({ queue: [...s.queue, ...fresh] });
      saveQueue();
      toast(fresh.length === 1 ? getT().offline.queuedOne(fresh[0]!.title) : getT().offline.queued(fresh.length));
      void pump();
    },

    remove: async (ids) => {
      if (!offline) return;
      const drop = new Set(ids);
      set((s) => ({ queue: s.queue.filter((t) => !drop.has(t.id)) }));
      saveQueue();
      const current = get().current;
      if (current && drop.has(current.id)) await offline.cancel(current.id);
      for (const id of ids) {
        if (!get().entries[id]) continue;
        await offline.remove(id).catch(() => {});
        set((s) => {
          const { [id]: _gone, ...entries } = s.entries;
          return { entries };
        });
      }
      void get().refreshVolumes();
    },

    cancelAll: () => {
      const current = get().current;
      set({ queue: [] });
      saveQueue();
      if (current && offline) void offline.cancel(current.id);
    },

    setVolume: async (volume) => {
      if (!offline || get().moving) return;
      set({ volume });
      store(VOLUME_KEY, volume);
      const toMove = Object.values(get().entries).filter((e) => e.volume !== volume);
      if (!toMove.length) return;
      set({ moving: { done: 0, total: toMove.length } });
      let failed = 0;
      for (const entry of toMove) {
        try {
          const moved = await offline.move(entry.track.id, volume);
          set((s) => ({ entries: { ...s.entries, [moved.track.id]: moved } }));
        } catch {
          failed++;
        }
        set((s) => ({ moving: s.moving && { ...s.moving, done: s.moving.done + 1 } }));
      }
      set({ moving: null });
      await get().refreshVolumes();
      toast(failed ? getT().offline.moveFailed(failed) : getT().offline.moved(toMove.length), failed ? "error" : "info");
    },
  };
});

/** Bytes taken by the offline songs on each storage. */
export function usedBytes(entries: Record<string, OfflineEntry>, volume?: number): number {
  let total = 0;
  for (const e of Object.values(entries)) if (volume === undefined || e.volume === volume) total += e.size;
  return total;
}

export const formatBytes = (n: number) =>
  n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : n >= 1024 ** 2 ? `${Math.round(n / 1024 ** 2)} MB` : `${Math.max(0, Math.round(n / 1024))} KB`;
