import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

/**
 * Quick updates (Android): the app's screens and its YouTube code are web files, which a new release can replace
 * without a new APK. See MusikeWebUpdatePlugin.java for how a downloaded build is checked, used from the next start
 * and undone if it doesn't start.
 */
const MANIFEST = "https://github.com/lucksos/FastMusike/releases/latest/download/FastMusike-web.json";
const RELEASES = "https://github.com/lucksos/FastMusike/releases/download";

export interface WebState {
  /** What the web files may expect from this app's native code. */
  nativeApi: number;
  /** The APK's own build (38 for 1.5.1-fast.38). */
  apk: number;
  /** The downloaded build in use, 0 when the APK's own files are. */
  running: number;
  /** This start is the first try of `running`. */
  trying: number;
  /** Downloaded and waiting for the next start. */
  ready: number;
  /** A build that didn't start and was undone (until the app has said so). */
  undone: number;
  /** Builds that didn't start: never fetched again. */
  bad: number[];
}

/** FastMusike-web.json, written by .github/workflows/android.yml next to each release's APK. */
export interface WebManifest {
  build: number;
  version: string;
  /** The lowest NATIVE_API this build works with. */
  requires: number;
  file: string;
  size: number;
  signature: string;
}

interface Plugin {
  state(): Promise<WebState>;
  confirm(): Promise<void>;
  apply(): Promise<void>;
  manifest(options: { url: string }): Promise<WebManifest>;
  fetch(options: { url: string; build: number; signature: string }): Promise<{ build: number }>;
  reset(): Promise<void>;
  addListener(event: "progress", fn: (e: { received: number; total: number }) => void): Promise<PluginListenerHandle>;
}

const Native = registerPlugin<Plugin>("MusikeWebUpdate");

/** Null where quick updates don't exist (everywhere but Android, and Android apps built before them). */
export const webUpdates = Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("MusikeWebUpdate") ? {
  state: () => Native.state(),
  confirm: () => Native.confirm(),
  /** Uses the waiting build now (reloads the page). */
  apply: () => Native.apply(),
  reset: () => Native.reset(),
  manifest: () => Native.manifest({ url: MANIFEST }),

  /** The build the app shows as its version: the downloaded one in use, or the APK's. */
  current: (s: WebState) => Math.max(s.apk, s.running),

  /** Whether this release can come in as a quick update, and isn't here already. */
  wanted(s: WebState, m: WebManifest): boolean {
    return (
      Number.isInteger(m.build) &&
      m.build > Math.max(s.apk, s.running, s.ready) &&
      m.requires <= s.nativeApi &&
      !s.bad.includes(m.build) &&
      typeof m.file === "string" &&
      /^FastMusike-web-[\w.-]+\.zip$/.test(m.file) &&
      !!m.signature
    );
  },

  /** Downloads, checks and unpacks the build; it's used from the next start. */
  async fetch(m: WebManifest, onProgress?: (fraction: number) => void): Promise<void> {
    const listener = await Native.addListener("progress", (e) => {
      const total = e.total > 0 ? e.total : m.size;
      if (total > 0) onProgress?.(Math.min(1, e.received / total));
    });
    try {
      await Native.fetch({ url: `${RELEASES}/fast-${m.version}/${m.file}`, build: m.build, signature: m.signature });
    } finally {
      void listener.remove();
    }
  },
} : null;
