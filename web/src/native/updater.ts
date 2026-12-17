import { App } from "@capacitor/app";
import { Capacitor, CapacitorHttp, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { UpdateInfo, Updater } from "../lib/apiTypes";

/**
 * FastMusike updates itself from the GitHub Releases of its repository, which .github/workflows/android.yml
 * publishes on every push to main (tag "fast-1.5.1-fast.7", one APK attached). The repository is public, so no
 * token is involved: anyone can read its releases, nobody can publish to it from the app.
 */
const REPO = "lucksos/FastMusike";
const LATEST = `https://api.github.com/repos/${REPO}/releases/latest`;

/** MusikeUpdaterPlugin.java. */
interface UpdaterPlugin {
  download(options: { url: string }): Promise<{ path: string }>;
  install(options: { path: string }): Promise<{ needsPermission: boolean }>;
  openInBrowser(options: { url: string }): Promise<void>;
  addListener(event: "progress", fn: (e: { received: number; total: number }) => void): Promise<PluginListenerHandle>;
}
const Native = registerPlugin<UpdaterPlugin>("MusikeUpdater");

/** "fast-1.5.1-fast.7" → its versionCode, the same formula as mobile/android/app/build.gradle (105010007). */
export function codeOf(tag: string): number | null {
  const m = /^fast-(\d+)\.(\d+)\.(\d+)-fast\.(\d+)$/.exec(tag.trim());
  if (!m) return null;
  const [major, minor, patch, build] = m.slice(1).map(Number) as [number, number, number, number];
  return (major * 10000 + minor * 100 + patch) * 10000 + build;
}

interface Release {
  tag_name?: string;
  body?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: { name?: string; browser_download_url?: string; size?: number }[];
}

const ios = Capacitor.getPlatform() === "ios";
/** What this platform installs from a release. */
const ASSET = ios ? ".ipa" : ".apk";

const androidUpdater: Updater = {
  manualInstall: ios,

  async installed() {
    const info = await App.getInfo();
    return { version: info.version, code: Number(info.build) || 0 };
  },

  async check(): Promise<UpdateInfo | null> {
    const res = await CapacitorHttp.get({
      url: LATEST,
      headers: { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
      responseType: "json",
    });
    if (res.status === 404) return null; // no release published yet
    if (res.status !== 200) throw new Error(`GitHub answered ${res.status}`);
    const release = (typeof res.data === "string" ? JSON.parse(res.data) : res.data) as Release;
    const code = release.tag_name ? codeOf(release.tag_name) : null;
    const apk = release.assets?.find((a) => a.name?.endsWith(ASSET) && a.browser_download_url);
    if (release.draft || release.prerelease || code === null || !apk) return null;
    const { code: current } = await androidUpdater.installed();
    if (code <= current) return null;
    return {
      version: release.tag_name!.replace(/^fast-/, ""),
      code,
      notes: (release.body ?? "").trim(),
      // iPhone: the release page (the .ipa is installed with SideStore, on the phone itself).
      url: ios ? `https://github.com/${REPO}/releases/tag/${release.tag_name}` : apk.browser_download_url!,
      size: apk.size ?? 0,
    };
  },

  async download(info, onProgress) {
    const listener = await Native.addListener("progress", (e) => {
      const total = e.total > 0 ? e.total : info.size;
      if (total > 0) onProgress(Math.min(1, e.received / total));
    });
    try {
      return (await Native.download({ url: info.url })).path;
    } finally {
      void listener.remove();
    }
  },

  install: (path) => Native.install({ path }),
  openInBrowser: (info) => Native.openInBrowser({ url: info.url }),
};

/** Android installs its updates itself; the iPhone only says there is one (Apple allows installing through stores). */
export const updater: Updater | null = Capacitor.getPlatform() === "android" || ios ? androidUpdater : null;
