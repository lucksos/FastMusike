import { Capacitor } from "@capacitor/core";
import { DEFAULT_CLIENTS, directAudio, fetchRemoteClients, validClients, type DirectAudio } from "../../../server/src/directAudio";
import { msg, tr } from "../../../server/src/i18n";
import { trackInfo } from "../../../server/src/playlist";
import { search } from "../../../server/src/search";
import { rankFor } from "../lib/importList";
import { getLang } from "../i18n";
import { ApiError } from "../lib/apiTypes";
import { config } from "./shims/config";
import { nativeResolverAvailable, resolveNatively } from "./ytplayer";

/**
 * Resolves a track's audio on the phone, the job yt-dlp does on the server. On iOS the app's native side asks first
 * (ios/App/App/MusikeYouTube.swift); otherwise, and as iOS's fallback, the audio comes straight from YouTube's API
 * (server/src/directAudio.ts). Each platform's list of clients can be updated remotely (mobile/streaming.json); the
 * last one received is kept.
 */

const ios = Capacitor.getPlatform() === "ios";
// On iOS VISIONOS is bot-checked from the web view while the IOS client still answers; Android uses the client
// yt-dlp itself relies on.
const PLATFORM_CLIENTS = ios ? ["IOS", "VISIONOS"] : DEFAULT_CLIENTS;
const REMOTE_KEY = ios ? "ios" : "clients";
const CLIENTS_KEY = ios ? "musike:stream-clients-ios" : "musike:stream-clients";

const cache = new Map<string, DirectAudio>();
const inflight = new Map<string, Promise<DirectAudio>>();

function storedClients(): string[] {
  try {
    return validClients(JSON.parse(localStorage.getItem(CLIENTS_KEY) ?? "null")) ?? PLATFORM_CLIENTS;
  } catch {
    return PLATFORM_CLIENTS;
  }
}

/**
 * Asked as a last resort, after the published list and another upload of the song. Like VISIONOS it needs no
 * proof-of-origin token and its URLs need no deciphering; it answers some videos VISIONOS refuses ("sign in to
 * confirm you're not a bot"). Last, because the client the published list names is the one known to play well.
 */
const LAST_RESORT = ["ANDROID_VR"];

let clients = storedClients();

// Pick up a newer client list in the background; the stored one (or the default) is used meanwhile.
void fetchRemoteClients(REMOTE_KEY).then((remote) => {
  if (!remote) return;
  clients = remote;
  try {
    localStorage.setItem(CLIENTS_KEY, JSON.stringify(remote));
  } catch {
    /* storage unavailable: keep it for this session */
  }
});

/** iOS: the native resolver, or null to fall back to the in-app clients. */
async function resolveOnIos(id: string): Promise<DirectAudio | null> {
  if (!nativeResolverAvailable()) return null;
  try {
    const r = await resolveNatively(id, getLang() === "pt-BR" ? "pt-BR" : "en", config.location);
    if (r.error || !r.url) return null;
    const expire = Number(new URL(r.url).searchParams.get("expire")) * 1000;
    return {
      url: r.url,
      mime: r.mime || "audio/mp4",
      title: r.title,
      duration: r.duration,
      expiresAt: expire || Date.now() + 3 * 3600_000,
    };
  } catch {
    return null;
  }
}

async function resolve(id: string): Promise<DirectAudio> {
  const native = await resolveOnIos(id);
  if (native) {
    cache.set(id, native);
    return native;
  }
  try {
    const resolved = await directAudio(id, clients, getLang());
    cache.set(id, resolved);
    return resolved;
  } catch (e) {
    const reason = (e as Error).message;
    // YouTube won't give this upload without an account (age restriction, a bot check) or not in this country.
    // The same song is usually up more than once (the album track, the music video, a lyric video): play another.
    const other = await alternate(id).catch(() => null);
    if (other) return other;
    const last = LAST_RESORT.filter((c) => !clients.includes(c));
    if (last.length) {
      try {
        const resolved = await directAudio(id, last, getLang());
        cache.set(id, resolved);
        return resolved;
      } catch {
        /* keep the first client's reason: it's the one that explains */
      }
    }
    throw new ApiError(404, explain(reason));
  }
}

/** One upload's audio: the iPhone's native resolver first (the in-app clients get bot-checked there), then ours. */
async function resolveOne(id: string): Promise<DirectAudio> {
  return (await resolveOnIos(id)) ?? directAudio(id, clients, getLang());
}

// ── Another upload of the same song ─────────────────────────────────────────────────────────────────────────────

const ALT_KEY = "musike:alt-streams";
/** Original id → the upload that played instead, so the next time goes straight to it. */
const alternates: Record<string, string> = (() => {
  try {
    return JSON.parse(localStorage.getItem(ALT_KEY) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
})();

function rememberAlternate(id: string, alt: string) {
  alternates[id] = alt;
  const keys = Object.keys(alternates);
  for (const k of keys.slice(0, Math.max(0, keys.length - 500))) delete alternates[k];
  try {
    localStorage.setItem(ALT_KEY, JSON.stringify(alternates));
  } catch {
    /* storage unavailable: remembered for this session */
  }
}

/**
 * The audio of another upload of the same song, or null. Finds the song's title, artist and length (YouTube
 * Music still describes uploads it won't play), searches for it and tries the closest matches: same title and
 * artist, length within a few seconds, not live or a remix. Only confident matches are tried.
 */
async function alternate(id: string): Promise<DirectAudio | null> {
  const known = alternates[id];
  if (known) {
    try {
      const r = await resolveOne(known);
      cache.set(id, r);
      return r;
    } catch {
      delete alternates[id];
    }
  }
  const info = await trackInfo(id, getLang());
  if (!info) return null;
  const want = { title: info.title, artist: info.artist, duration: info.duration };
  const { options, doubtful } = rankFor(
    (await search(`${info.title} ${info.artist}`, "song", getLang())).filter((t) => t.id !== id),
    want,
  );
  if (doubtful) return null;
  for (const candidate of options.slice(0, 3)) {
    // Each one has to fit on its own, not only the best: never swap in a different song.
    if (rankFor([candidate], want).doubtful) continue;
    try {
      const r = await resolveOne(candidate.id);
      cache.set(id, r);
      rememberAlternate(id, candidate.id);
      return r;
    } catch {
      /* this upload is blocked too: next */
    }
  }
  return null;
}

/** YouTube's reason, said plainly: "sign in" here means the video needs an account this app doesn't use. */
function explain(reason: string): string {
  const lang = getLang();
  if (/sign in|log ?in|fa[çc]a login|inicie sess|confirm/i.test(reason)) return tr(lang, msg("needsAccount"));
  if (/country|pa[ií]s|region|regi[ãa]o/i.test(reason)) return tr(lang, msg("notInCountry"));
  return reason || tr(lang, msg("noAudio"));
}

/** A track's stream, from cache while its URL is still good for a minute or more. */
export function resolveAudio(id: string): Promise<DirectAudio> {
  const hit = cache.get(id);
  if (hit && hit.expiresAt - Date.now() > 60_000) return Promise.resolve(hit);
  let job = inflight.get(id);
  if (!job) {
    job = resolve(id).finally(() => inflight.delete(id));
    inflight.set(id, job);
  }
  return job;
}

/** Forgets the stream behind a URL that stopped working, so the next try resolves a fresh one. */
export function forgetUrl(url: string) {
  for (const [id, r] of cache) if (r.url === url) cache.delete(id);
}
