import { Constants, type Innertube } from "youtubei.js";
import type { Lang } from "./i18n.js";
import { text, withClient } from "./search.js";

/**
 * A track's audio asked straight from YouTube's API, without yt-dlp. The Android app plays it this way, and the
 * server falls back to it when yt-dlp fails (YouTube's bot check on some connections, an outdated yt-dlp).
 *
 * YouTube only serves the first megabyte of a stream to most clients unless the request carries a proof-of-origin
 * token. A few clients don't need one; VISIONOS (the Apple Vision Pro app) is the one yt-dlp itself relies on, and
 * its URLs need no deciphering either. When YouTube changes that, the list of clients can be updated remotely
 * (mobile/streaming.json in the repository) without shipping a new version.
 */

export const DEFAULT_CLIENTS = ["VISIONOS"];

/**
 * Where the app can make YouTube's proof-of-origin token for a session (the phone: web/src/native/potoken.ts), stream
 * links carry it. Nothing sets it on the server, which uses yt-dlp.
 */
let poTokenFor: ((yt: Innertube) => Promise<string | undefined>) | null = null;
export function setPoTokenProvider(provider: (yt: Innertube) => Promise<string | undefined>) {
  poTokenFor = provider;
}
// FastMusike's own copy (lucksos/FastMusike), so switching clients doesn't depend on the original project.
const REMOTE_CONFIG = "https://raw.githubusercontent.com/lucksos/FastMusike/main/mobile/streaming.json";

export interface DirectAudio {
  url: string;
  mime: string;
  title: string;
  duration: number;
  /** When the URL stops working (ms). */
  expiresAt: number;
  /** The YouTube client that gave it (so a client whose URLs stop playing can be put last). */
  client?: string;
}

export const validClients = (v: unknown): string[] | null =>
  Array.isArray(v) && v.length > 0 && v.every((c) => typeof c === "string" && /^[A-Z_]{2,30}$/.test(c)) ? (v as string[]) : null;

/**
 * The client list published in the repository, or null when it can't be read. `clients` is the list for the server
 * and Android; a platform can have its own (`ios`).
 */
export async function fetchRemoteClients(key: "clients" | "ios" = "clients"): Promise<string[] | null> {
  try {
    const res = await fetch(REMOTE_CONFIG, { signal: AbortSignal.timeout(6000) });
    return validClients(((await res.json()) as Record<string, unknown>)[key]);
  } catch {
    return null; // offline or no config: keep what we have
  }
}

/** Tries each client in turn. Throws with YouTube's reason (or an empty message) when none of them has audio. */
export async function directAudio(id: string, clients: string[], lang?: Lang): Promise<DirectAudio> {
  let reason = "";
  for (const client of clients) {
    try {
      let pot: string | undefined;
      const info: any = await withClient(async (yt) => {
        // Made once per session (a few seconds the first time), then reused.
        pot = poTokenFor ? await poTokenFor(yt).catch(() => undefined) : undefined;
        return yt.getBasicInfo(id, { client: client as never });
      }, lang);
      const status = info.playability_status;
      if (status?.status && status.status !== "OK") {
        reason = text(status.reason) || reason;
        continue;
      }
      const formats: any[] = [...(info.streaming_data?.adaptive_formats ?? []), ...(info.streaming_data?.formats ?? [])].filter(
        (f) => f.has_audio && !f.has_video && typeof f.url === "string",
      );
      // AAC (m4a) first: it plays everywhere. Highest bitrate within the same kind.
      const best = formats.sort(
        (a, b) => Number(b.mime_type?.startsWith("audio/mp4")) - Number(a.mime_type?.startsWith("audio/mp4")) || (b.bitrate ?? 0) - (a.bitrate ?? 0),
      )[0];
      if (!best) continue;
      const expire = Number(new URL(best.url).searchParams.get("expire")) * 1000;
      const url = pot && !best.url.includes("&pot=") ? `${best.url}&pot=${encodeURIComponent(pot)}` : best.url;
      return {
        url,
        mime: best.mime_type?.startsWith("audio/webm") ? "audio/webm" : "audio/mp4",
        title: info.basic_info?.title ?? "",
        duration: info.basic_info?.duration ?? 0,
        expiresAt: expire || Date.now() + 3 * 3600_000,
        client,
      };
    } catch (e) {
      reason = (e as Error).message || reason;
    }
  }
  throw new Error(reason);
}

/**
 * The browser identity each client presents to YouTube, by the name its stream URLs carry (c=VISIONOS...). The phone
 * fetches a stream with the identity of the client that asked for it, as youtubei.js did when asking.
 */
export function clientUserAgents(): Record<string, string> {
  const agents: Record<string, string> = {};
  for (const c of Object.values(Constants.CLIENTS) as { NAME?: string; USER_AGENT?: string }[]) {
    if (c.NAME && c.USER_AGENT) agents[c.NAME] = c.USER_AGENT;
  }
  return agents;
}
