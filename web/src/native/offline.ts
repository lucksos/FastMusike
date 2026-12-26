import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import type { OfflineBackend, OfflineEntry } from "../lib/apiTypes";
import type { Track } from "../lib/types";
import { agentForUrl } from "./audio";
import { Files } from "./files";

/**
 * The list of songs kept for offline listening, in the app's private storage next to the library. The audio files
 * themselves live in the app's folder on the chosen storage (MusikeFilesPlugin.java). Streams come from the YouTube
 * side of the backend, loaded on demand like everywhere else.
 */
const INDEX = "offline.json";
const where = { directory: Directory.Data, encoding: Encoding.UTF8 } as const;

let entries = new Map<string, OfflineEntry>();
let loading: Promise<OfflineEntry[]> | null = null;

async function save() {
  await Filesystem.writeFile({ path: INDEX, data: JSON.stringify([...entries.values()]), ...where });
}

const valid = (e: unknown): e is OfflineEntry => {
  const v = e as Partial<OfflineEntry> | null;
  return !!v && typeof v.path === "string" && typeof v.track?.id === "string" && typeof v.volume === "number";
};

async function readIndex(): Promise<OfflineEntry[]> {
  let list: OfflineEntry[] = [];
  try {
    const { data } = await Filesystem.readFile({ path: INDEX, ...where });
    const parsed = JSON.parse(typeof data === "string" ? data : await data.text()) as unknown;
    if (Array.isArray(parsed)) list = parsed.filter(valid);
  } catch {
    /* nothing saved yet */
  }
  if (list.length) {
    // Files deleted by hand are forgotten; songs on an SD card that is out right now are kept (they come back).
    const volumes = new Set((await Files.volumes()).volumes.map((v) => v.index));
    const { exists } = await Files.exists({ paths: list.map((e) => e.path) });
    const kept = list.filter((e, i) => exists[i] || !volumes.has(e.volume));
    entries = new Map(kept.map((e) => [e.track.id, e]));
    if (kept.length !== list.length) await save().catch(() => {});
  }
  return [...entries.values()];
}

/** The local file for a song, when it is downloaded and its storage is present. */
export async function localPath(id: string): Promise<string | null> {
  await (loading ??= readIndex());
  return entries.get(id)?.path ?? null;
}

type Resolve = (id: string) => Promise<{ url: string; mime: string }>;
type Forget = (url: string) => void;

export function makeOffline(resolve: Resolve, forget: Forget): OfflineBackend {
  return {
    load: () => (loading ??= readIndex()),

    async volumes() {
      return (await Files.volumes()).volumes.map(({ index, removable, free, total }) => ({ index, removable, free, total }));
    },

    async download(track: Track, volume, onProgress) {
      await (loading ??= readIndex());
      const listener = await Files.addListener("progress", (e) => {
        if (e.id === track.id && e.total > 0) onProgress(Math.min(1, e.received / e.total));
      });
      try {
        // A stream address can expire between resolving and downloading: one fresh try.
        for (let attempt = 0; ; attempt++) {
          const stream = await resolve(track.id);
          try {
            const { path, size } = await Files.download({
              id: track.id,
              url: stream.url,
              ext: stream.mime.startsWith("audio/webm") ? "fmkw" : "fmka",
              volume,
              userAgent: agentForUrl(stream.url),
            });
            const old = entries.get(track.id);
            if (old && old.path !== path) await Files.remove({ path: old.path }).catch(() => {});
            const entry: OfflineEntry = { track, path, size, volume, at: Date.now() };
            entries.set(track.id, entry);
            await save();
            return entry;
          } catch (e) {
            if ((e as { code?: string }).code === "expired" && attempt === 0) {
              forget(stream.url);
              continue;
            }
            throw e;
          }
        }
      } finally {
        void listener.remove();
      }
    },

    cancel: (id) => Files.cancel({ id }),

    async remove(id) {
      const entry = entries.get(id);
      if (!entry) return;
      await Files.remove({ path: entry.path }).catch(() => {});
      entries.delete(id);
      await save();
    },

    async move(id, volume) {
      const entry = entries.get(id);
      if (!entry) throw new Error("Not downloaded");
      if (entry.volume === volume) return entry;
      const { path } = await Files.move({ path: entry.path, volume });
      const moved = { ...entry, path, volume };
      entries.set(id, moved);
      await save();
      return moved;
    },
  };
}
