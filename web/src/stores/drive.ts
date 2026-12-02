import { create } from "zustand";
import { getT } from "../i18n";
import { drive, type DriveBackup } from "../lib/api";
import { createBackup, type Backup } from "../lib/backup";
import { useLibrary } from "./library";
import { toast } from "./ui";

/**
 * Backups in Google Drive's hidden app folder (FastMusike on Android; `drive` is null elsewhere and nothing here
 * runs). Keeps the 10 newest. The automatic backup follows changes to playlists and favorites (not the history,
 * which changes with every song), at most every 30 minutes.
 */
type Status = "idle" | "connecting" | "backingUp" | "listing" | "restoring";

interface DriveState {
  available: boolean;
  connected: boolean;
  auto: boolean;
  lastBackup: string | null;
  status: Status;
  backups: DriveBackup[] | null;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  backupNow: (quiet?: boolean) => Promise<void>;
  setAuto: (on: boolean) => void;
  listBackups: () => Promise<void>;
  fetchBackup: (b: DriveBackup) => Promise<Backup | null>;
}

const KEY = "musike:drive";
const KEEP = 10;
const AUTO_GAP = 30 * 60_000;

interface Saved {
  connected: boolean;
  auto: boolean;
  lastBackup: string | null;
}

function readSaved(): Saved {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Saved>;
    return { connected: v.connected === true, auto: v.auto !== false, lastBackup: typeof v.lastBackup === "string" ? v.lastBackup : null };
  } catch {
    return { connected: false, auto: true, lastBackup: null };
  }
}

const isSetupProblem = (e: unknown) => {
  const msg = String((e as Error)?.message ?? "");
  // Google answers DEVELOPER_ERROR (10) when the app's OAuth client is missing or doesn't match its signature.
  return /\b10\b|DEVELOPER_ERROR|denied/i.test(msg) || (e as { code?: string })?.code === "denied";
};

export const useDrive = create<DriveState>((set, get) => {
  const persist = () => {
    const { connected, auto, lastBackup } = get();
    try {
      localStorage.setItem(KEY, JSON.stringify({ connected, auto, lastBackup }));
    } catch {
      /* private mode */
    }
  };

  return {
    available: !!drive,
    ...readSaved(),
    status: "idle",
    backups: null,

    connect: async () => {
      if (!drive || get().status !== "idle") return;
      set({ status: "connecting" });
      try {
        await drive.connect(true);
        set({ connected: true, status: "idle" });
        persist();
        await get().backupNow();
      } catch (e) {
        set({ status: "idle" });
        if ((e as { code?: string }).code !== "cancelled") toast(isSetupProblem(e) ? getT().drive.setupNeeded : getT().drive.failed, "error");
      }
    },

    disconnect: async () => {
      if (!drive) return;
      await drive.disconnect().catch(() => {});
      set({ connected: false, backups: null });
      persist();
    },

    backupNow: async (quiet = false) => {
      if (!drive || !get().connected || get().status === "backingUp") return;
      set({ status: "backingUp" });
      try {
        await drive.connect(false).catch(async (e) => {
          // Consent withdrawn (or never finished): ask again only when the user pressed the button.
          if (quiet) throw e;
          await drive!.connect(true);
        });
        const backup = await createBackup();
        const stamp = backup.exportedAt.replace(/[:T]/g, "-").slice(0, 16);
        const saved = await drive.upload(`fastmusike-backup-${stamp}.json`, JSON.stringify(backup));
        set({ lastBackup: saved.modifiedTime || backup.exportedAt, status: "idle" });
        persist();
        if (!quiet) toast(getT().drive.done);
        // Older backups beyond the newest few are removed.
        const all = await drive.list().catch(() => [] as DriveBackup[]);
        set({ backups: all });
        for (const old of all.slice(KEEP)) await drive.remove(old.id).catch(() => {});
      } catch (e) {
        set({ status: "idle" });
        if (!quiet) toast(isSetupProblem(e) ? getT().drive.setupNeeded : getT().drive.failed, "error");
      }
    },

    setAuto: (auto) => {
      set({ auto });
      persist();
    },

    listBackups: async () => {
      if (!drive || !get().connected) return;
      set({ status: "listing" });
      try {
        await drive.connect(false).catch(() => drive!.connect(true));
        set({ backups: (await drive.list()).slice(0, KEEP), status: "idle" });
      } catch (e) {
        set({ status: "idle" });
        toast(isSetupProblem(e) ? getT().drive.setupNeeded : getT().drive.failed, "error");
      }
    },

    fetchBackup: async (b) => {
      if (!drive) return null;
      set({ status: "restoring" });
      try {
        const text = await drive.download(b.id);
        const data = JSON.parse(text) as Partial<Backup>;
        if (data?.format !== "musike-backup" || !data.library) throw new Error(getT().backup.notBackup);
        if (typeof data.version !== "number" || data.version > 1) throw new Error(getT().backup.newer);
        return data as Backup;
      } catch (e) {
        toast(e instanceof SyntaxError ? getT().backup.unreadable : (e as Error).message || getT().drive.failed, "error");
        return null;
      } finally {
        set({ status: "idle" });
      }
    },
  };
});

/** Starts the automatic backup; returns its cleanup. */
export function startDriveBackups(): () => void {
  if (!drive) return () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    const { connected, auto, lastBackup } = useDrive.getState();
    if (!connected || !auto) return;
    clearTimeout(timer);
    const since = lastBackup ? Date.now() - Date.parse(lastBackup) : Infinity;
    // A minute after the last change, or when the 30-minute gap ends.
    timer = setTimeout(() => void useDrive.getState().backupNow(true), Math.max(60_000, AUTO_GAP - since));
  };
  const unsubscribe = useLibrary.subscribe((s, prev) => {
    if (s.status !== "ready" || prev.status !== "ready") return; // the first load is not a change
    if (s.favorites !== prev.favorites || s.playlists !== prev.playlists) schedule();
  });
  return () => {
    unsubscribe();
    clearTimeout(timer);
  };
}
