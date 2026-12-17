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
  /** Why the last download or install failed, in the words shown to the user. */
  failure: string;
  check: (manual?: boolean) => Promise<void>;
  install: () => Promise<void>;
  openInBrowser: () => void;
}

/** The download's error, said plainly (Android's own message otherwise, so it can be reported). */
function describe(e: unknown): string {
  const t = getT();
  const message = (e as { message?: string })?.message ?? "";
  if (/trust anchor|certif|SSL|handshake/i.test(message)) return t.updates.certificate;
  return message ? t.updates.failedWith(message) : t.updates.failed;
}

const LAST_CHECK = "musike:update-checked";
const EVERY = 6 * 3600_000;

export const useUpdate = create<UpdateState>((set, get) => ({
  installed: null,
  status: "idle",
  info: null,
  progress: 0,
  failure: "",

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
    // iPhone: installed from the computer; this opens the release page with the .ipa.
    if (updater.manualInstall) return get().openInBrowser();
    set({ status: "downloading", progress: 0, failure: "" });
    try {
      const path = await updater.download(info, (progress) => set({ progress }));
      set({ status: "opening" });
      const { needsPermission } = await updater.install(path);
      // Android's installer takes over from here (or its permission screen, the first time).
      set({ status: needsPermission ? "needsPermission" : "available" });
    } catch (e) {
      const failure = describe(e);
      set({ status: "error", failure });
      toast(failure, "error", { label: getT().updates.browser, run: () => get().openInBrowser() });
    }
  },

  openInBrowser: () => {
    const { info } = get();
    if (updater && info) void updater.openInBrowser(info).catch(() => toast(getT().updates.noBrowser, "error"));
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
