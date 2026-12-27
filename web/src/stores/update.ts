import { create } from "zustand";
import { getT } from "../i18n";
import { updater, webUpdates, type UpdateInfo } from "../lib/api";
import type { WebState } from "../native/webUpdate";
import { usePlayer } from "../player/player";
import { toast } from "./ui";

/** The app's own updates (FastMusike on Android and iPhone). `updater` is null everywhere else and nothing here runs. */
type Status = "idle" | "checking" | "upToDate" | "available" | "downloading" | "opening" | "needsPermission" | "error";
/** Quick updates (Android): the web files of a new release, without a new APK. */
type QuickStatus = "idle" | "fetching" | "ready" | "error";

interface UpdateState {
  installed: string | null;
  status: Status;
  info: UpdateInfo | null;
  /** 0..1 while downloading. */
  progress: number;
  /** Why the last download or install failed, in the words shown to the user. */
  failure: string;

  /** Null where quick updates don't exist. */
  web: WebState | null;
  quickOn: boolean;
  quickStatus: QuickStatus;
  quickProgress: number;
  quickFailure: string;

  check: (manual?: boolean) => Promise<void>;
  install: () => Promise<void>;
  openInBrowser: () => void;
  setQuickOn: (on: boolean) => void;
  applyQuick: () => Promise<void>;
  resetQuick: () => Promise<void>;
}

/** The download's error, said plainly (Android's own message otherwise, so it can be reported). */
function describe(e: unknown): string {
  const t = getT();
  const message = (e as { message?: string })?.message ?? "";
  if (/trust anchor|certif|SSL|handshake/i.test(message)) return t.updates.certificate;
  return message ? t.updates.failedWith(message) : t.updates.failed;
}

const LAST_CHECK = "musike:update-checked";
const QUICK_KEY = "musike:quick-updates";
const QUICK_SEEN = "musike:quick-seen";
/** Quick updates often carry YouTube fixes: look a few times a day. */
const EVERY = 2 * 3600_000;

function readQuickOn(): boolean {
  try {
    return localStorage.getItem(QUICK_KEY) !== "off";
  } catch {
    return true;
  }
}

/** "1.5.1-fast.38" with another build number. */
const withBuild = (version: string, build: number) => version.replace(/fast\.\d+$/, `fast.${build}`);
/** The build in a version code (105010038 → 38). */
const buildOf = (code: number) => code % 10000;

export const useUpdate = create<UpdateState>((set, get) => ({
  installed: null,
  status: "idle",
  info: null,
  progress: 0,
  failure: "",
  web: null,
  quickOn: readQuickOn(),
  quickStatus: "idle",
  quickProgress: 0,
  quickFailure: "",

  check: async (manual = false) => {
    if (!updater || get().status === "checking" || get().status === "downloading") return;
    set({ status: "checking" });
    try {
      // Quick update first: when the new release can come in that way, there's no APK to install.
      const web = await quickCheck(manual);
      const [mine, found] = await Promise.all([updater.installed(), updater.check()]);
      const covered = web ? Math.max(web.running, web.ready) : 0;
      const info = found && buildOf(found.code) > covered ? found : null;
      set({ installed: shownVersion(mine.version, web), info, status: info ? "available" : "upToDate" });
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

  setQuickOn: (quickOn) => {
    set({ quickOn });
    try {
      localStorage.setItem(QUICK_KEY, quickOn ? "on" : "off");
    } catch {
      /* private mode */
    }
    if (quickOn) void get().check(true);
  },

  applyQuick: async () => {
    if (!webUpdates) return;
    try {
      await webUpdates.apply(); // the page reloads into the new version
    } catch (e) {
      toast(describe(e), "error");
    }
  },

  resetQuick: async () => {
    if (!webUpdates) return;
    await webUpdates.reset();
    const web = await webUpdates.state();
    set({ web, quickStatus: "idle" });
    toast(getT().updates.quickResetDone);
  },
}));

/**
 * Looks for a quick update and, if there is one, downloads it in the background. Returns where things stand
 * afterwards (null where quick updates don't exist).
 */
async function quickCheck(manual: boolean): Promise<WebState | null> {
  if (!webUpdates) return null;
  let web = await webUpdates.state();
  useUpdate.setState({ web });
  if (!useUpdate.getState().quickOn || useUpdate.getState().quickStatus === "fetching") return web;
  let manifest;
  try {
    manifest = await webUpdates.manifest();
  } catch {
    return web; // older releases have none; offline
  }
  if (!webUpdates.wanted(web, manifest)) return web;
  useUpdate.setState({ quickStatus: "fetching", quickProgress: 0, quickFailure: "" });
  try {
    await webUpdates.fetch(manifest, (quickProgress) => useUpdate.setState({ quickProgress }));
    web = await webUpdates.state();
    useUpdate.setState({ web, quickStatus: "ready" });
    // Discreet: nothing interrupts the music. While nothing plays, offer to use it now.
    const t = getT();
    const playing = usePlayer.getState().status === "playing";
    if (!playing || manual) {
      toast(t.updates.quickReadyToast(manifest.version), "info", { label: t.updates.quickApply, run: () => void useUpdate.getState().applyQuick() });
    }
  } catch (e) {
    // Shown after "The quick update failed:", so only the reason.
    const reason = (e as { message?: string })?.message || getT().updates.failed;
    useUpdate.setState({ quickStatus: "error", quickFailure: reason });
  }
  return web;
}

function shownVersion(apkVersion: string, web: WebState | null): string {
  return web && web.running > web.apk ? withBuild(apkVersion, web.running) : apkVersion;
}

/**
 * At start: tells the native side this version opened fine (quick updates are undone otherwise), says once that a
 * quick update came in or was undone, then quietly looks for a new version, at most every few hours.
 */
export function checkForUpdatesLater() {
  if (!updater) return;
  void (async () => {
    const mine = await updater.installed().catch(() => null);
    if (!webUpdates) {
      if (mine) useUpdate.setState({ installed: mine.version });
      return;
    }
    const web = await webUpdates.state().catch(() => null);
    if (!web) return;
    useUpdate.setState({ web, installed: mine ? shownVersion(mine.version, web) : null });
    // The screen is up: this version works.
    setTimeout(() => {
      void webUpdates!.confirm().then(async () => useUpdate.setState({ web: await webUpdates!.state() }));
    }, 3000);
    const t = getT();
    if (web.undone) toast(t.updates.quickUndone, "error");
    let seen = 0;
    try {
      seen = Number(localStorage.getItem(QUICK_SEEN)) || 0;
      localStorage.setItem(QUICK_SEEN, String(web.running));
    } catch {
      /* private mode */
    }
    if (web.running > 0 && web.running !== seen && mine) toast(t.updates.quickDone(withBuild(mine.version, web.running)));
  })();
  const due = () => {
    try {
      return Date.now() - (Number(localStorage.getItem(LAST_CHECK)) || 0) >= EVERY;
    } catch {
      return true;
    }
  };
  // The app can stay open for days on Android (the music keeps it): look again when it comes back to the front.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && due()) void useUpdate.getState().check();
  });
  if (due()) setTimeout(() => void useUpdate.getState().check(), 6000);
}
