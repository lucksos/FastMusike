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

/** The native player's own log (MusikeAudioPlugin.java): what it did while the app's JavaScript may have slept. */
export async function nativePlayerLog(): Promise<string[]> {
  if (Capacitor.getPlatform() !== "android") return [];
  try {
    return ((await (Audio as unknown as { journal(): Promise<{ lines: string[] }> }).journal()).lines ?? []);
  } catch {
    return []; // older app without it
  }
}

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

/** Client name ("VISIONOS") -> the browser identity that client presents (filled once youtubei.js has loaded). */
let clientAgents: Record<string, string> = {};

/** Streams are fetched with the identity of the client that asked for them (see MusikeAudioPlugin.agentFor). */
export function setClientAgents(agents: Record<string, string>) {
  clientAgents = agents;
  if (Capacitor.getPlatform() === "android") void Audio.command({ cmd: "agents", clientAgents: agents });
  // iPhone: the player listens on the WebView's own message channel (MusikeAudio.swift).
  (globalThis as { webkit?: { messageHandlers?: { musikeAudio?: { postMessage(m: unknown): void } } } }).webkit?.messageHandlers?.musikeAudio?.postMessage({
    cmd: "agents",
    clientAgents: agents,
  });
}

/** The identity to fetch a stream URL with (offline downloads): its client's, else the WebView's. */
export function agentForUrl(url: string): string {
  try {
    const client = new URL(url).searchParams.get("c");
    if (client && clientAgents[client]) return clientAgents[client];
  } catch {
    /* not a URL */
  }
  return navigator.userAgent;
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
