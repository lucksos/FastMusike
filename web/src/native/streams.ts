import { Capacitor } from "@capacitor/core";
import { clientUserAgents, DEFAULT_CLIENTS, directAudio, fetchRemoteClients, setPoTokenProvider, validClients, type DirectAudio } from "../../../server/src/directAudio";
import { dropPageIdentity, pageAgent, pageAudio, sessionPoToken } from "./potoken";
import { setClientAgents } from "./audio";
import { msg, tr } from "../../../server/src/i18n";
import { trackInfo } from "../../../server/src/playlist";
import { freshSession, search } from "../../../server/src/search";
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

// The player and the downloads present the same identity as the client that asked for each stream.
setClientAgents(clientUserAgents());
// Stream links carry YouTube's proof-of-origin token, made in this web view (see potoken.ts).
setPoTokenProvider(sessionPoToken);

// ── Clients whose links stopped playing ─────────────────────────────────────────────────────────────────────────
// YouTube sometimes hands out a client's links but refuses them when the player opens them ("YouTube stopped serving
// this track"). Since December 2026 that happens now and then to VISIONOS, and a fresh link from a new session
// usually plays: so the first refusal only renews the session. A client refused again soon after goes to the end of
// the list for a little while, so the next try asks another one.
const SUSPECT_KEY = "musike:stream-suspect";
const SUSPECT_FOR = 10 * 60_000;
const REFUSALS_WITHIN = 10 * 60_000;
const refusedAt: Record<string, number> = {};
const suspect: Record<string, number> = (() => {
  try {
    return JSON.parse(localStorage.getItem(SUSPECT_KEY) ?? "{}") as Record<string, number>;
  } catch {
    return {};
  }
})();

function markSuspect(client: string) {
  suspect[client] = Date.now() + SUSPECT_FOR;
  try {
    localStorage.setItem(SUSPECT_KEY, JSON.stringify(suspect));
  } catch {
    /* kept for this session */
  }
}

/** The clients to ask, in order: the published list, then the last resort; those whose links just failed, last. */
function ordered(list: string[]): string[] {
  const all = [...new Set([...list, ...LAST_RESORT])];
  const now = Date.now();
  const bad = (c: string) => (suspect[c] ?? 0) > now;
  return [...all.filter((c) => !bad(c)), ...all.filter(bad)];
}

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

/**
 * Android (apps with the hidden YouTube view): the song asked for from YouTube's own page, or null. Its stream is
 * then fetched with that view's identity; streams from the app's own requests, with their client's.
 */
let agentsForPage = false;
function useAgents(page: boolean) {
  if (page === agentsForPage) return;
  agentsForPage = page;
  setClientAgents(page ? { ...clientUserAgents(), VISIONOS: pageAgent, TVHTML5_SIMPLY: pageAgent } : clientUserAgents());
}

async function resolveOnPage(id: string): Promise<DirectAudio | null> {
  if (ios) return null;
  const r = await pageAudio(id, getLang() === "pt-BR" ? "pt" : "en", config.location || "US");
  if (!r) {
    useAgents(false);
    return null;
  }
  useAgents(true);
  const expire = Number(new URL(r.url).searchParams.get("expire")) * 1000;
  return { ...r, expiresAt: expire || Date.now() + 3 * 3600_000 };
}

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
  const native = (await resolveOnIos(id)) ?? (await resolveOnPage(id));
  if (native) {
    cache.set(id, native);
    return native;
  }
  try {
    const resolved = await directAudio(id, ordered(clients), getLang());
    cache.set(id, resolved);
    return resolved;
  } catch (e) {
    const reason = (e as Error).message;
    // YouTube won't give this upload without an account (age restriction, a bot check) or not in this country.
    // The same song is usually up more than once (the album track, the music video, a lyric video): play another.
    const other = await alternate(id).catch(() => null);
    if (other) return other;
    throw new ApiError(404, explain(reason));
  }
}

/** One upload's audio: the iPhone's native resolver first (the in-app clients get bot-checked there), then ours. */
async function resolveOne(id: string): Promise<DirectAudio> {
  return (await resolveOnIos(id)) ?? directAudio(id, ordered(clients), getLang());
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

/**
 * Forgets the stream behind a URL that wouldn't play, so the next try resolves a fresh one. A link refused right away
 * also renews the YouTube session; a client refused twice in a few minutes goes to the end of the list for a while.
 */
export function forgetUrl(url: string, refused = false) {
  for (const [id, r] of cache) {
    if (r.url !== url) continue;
    cache.delete(id);
    if (!refused) continue;
    if (agentsForPage) dropPageIdentity();
    freshSession();
    if (r.client) {
      const last = refusedAt[r.client] ?? 0;
      refusedAt[r.client] = Date.now();
      if (Date.now() - last < REFUSALS_WITHIN) markSuspect(r.client);
    }
  }
}
