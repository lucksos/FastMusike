import { create } from "zustand";
import { getT } from "../i18n";
import { updater, type UpdateInfo } from "../lib/api";
import { toast } from "./ui";

/** The app's own updates (FastMusike on Android). `updater` is null everywhere else and nothing here runs. */
type Status = "idle" | "checking" | "upToDate" | "available" | "downloading" | "opening" | "needsPermission" | "error";

interface UpdateState {
  installed: string | null;
  status: Status;
  info: UpdateInfo | null;
  /** 0..1 while downloading. */
  progress: number;
  check: (manual?: boolean) => Promise<void>;
  install: () => Promise<void>;
}

const LAST_CHECK = "musike:update-checked";
const EVERY = 6 * 3600_000;

export const useUpdate = create<UpdateState>((set, get) => ({
  installed: null,
  status: "idle",
  info: null,
  progress: 0,

  check: async (manual = false) => {
    if (!updater || get().status === "checking" || get().status === "downloading") return;
    set({ status: "checking" });
    try {
      const [mine, info] = await Promise.all([updater.installed(), updater.check()]);
      set({ installed: mine.version, info, status: info ? "available" : "upToDate" });
      try {
        localStorage.setItem(LAST_CHECK, String(Date.now()));
      } catch {
        /* private mode */
      }
      if (info && !manual) {
        toast(getT().updates.toast(info.version), "info", { label: getT().common.update, run: () => void get().install() });
      }
    } catch {
      // Offline or GitHub unreachable: say so only when the user asked.
      set({ status: manual ? "error" : "idle" });
    }
  },

  install: async () => {
    const { info, status } = get();
    if (!updater || !info || status === "downloading" || status === "opening") return;
    set({ status: "downloading", progress: 0 });
    try {
      const path = await updater.download(info, (progress) => set({ progress }));
      set({ status: "opening" });
      const { needsPermission } = await updater.install(path);
      // Android's installer takes over from here (or its permission screen, the first time).
      set({ status: needsPermission ? "needsPermission" : "available" });
    } catch {
      set({ status: "error" });
      toast(getT().updates.failed, "error");
    }
  },
}));

/** Quietly looks for a new version a little after start, at most every few hours. */
export function checkForUpdatesLater() {
  if (!updater) return;
  void updater.installed().then((mine) => useUpdate.setState({ installed: mine.version })).catch(() => {});
  let last = 0;
  try {
    last = Number(localStorage.getItem(LAST_CHECK)) || 0;
  } catch {
    /* private mode */
  }
  if (Date.now() - last < EVERY) return;
  setTimeout(() => void useUpdate.getState().check(), 6000);
}
