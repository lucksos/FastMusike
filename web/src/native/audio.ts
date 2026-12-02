import { Capacitor, registerPlugin } from "@capacitor/core";

/**
 * Android's native player (MusikeAudioPlugin.java, Media3 ExoPlayer), spoken to with the same commands and events
 * as the iOS one, so lib/audio.ts (NativeAudio) drives both. Settings > Performance can switch back to the WebView's
 * own <audio> ("webview"), applied when the app starts again.
 */
export type AudioEngine = "native" | "webview";
const KEY = "musike:audio-engine";

const Audio = registerPlugin<{
  command(message: Record<string, unknown>): Promise<void>;
  addListener(event: "event", fn: (e: { event: string; data?: Record<string, unknown> }) => void): Promise<unknown>;
}>("MusikeAudio");

export function audioEngine(): AudioEngine {
  try {
    return localStorage.getItem(KEY) === "webview" ? "webview" : "native";
  } catch {
    return "native";
  }
}

export function setAudioEngine(engine: AudioEngine) {
  try {
    localStorage.setItem(KEY, engine);
  } catch {
    /* private mode */
  }
}

/** The bridge NativeAudio posts to, or null to use a plain <audio>. */
export function androidAudioBridge(): { postMessage(message: unknown): void } | null {
  if (Capacitor.getPlatform() !== "android" || audioEngine() !== "native") return null;
  void Audio.addListener("event", (e) => {
    (globalThis as { __musikeAudioEvent?: (event: string, data: unknown) => void }).__musikeAudioEvent?.(e.event, e.data ?? {});
  });
  let first = true;
  return {
    postMessage(message) {
      const m = { ...(message as Record<string, unknown>) };
      // The streams are asked for with the same browser identity the WebView would use.
      if (first) {
        m.userAgent = navigator.userAgent;
        first = false;
      }
      void Audio.command(m);
    },
  };
}
