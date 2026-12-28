import { Capacitor, registerPlugin } from "@capacitor/core";
import { logPlayer } from "../lib/playerLog";
import mintScript from "./inject/potMint.inject.js?raw";
import { config } from "./shims/config";

/**
 * YouTube's proof-of-origin token, made on the phone the way YouTube's own web player makes it: its BotGuard check
 * runs in the app's web view, YouTube answers with an integrity token (valid about 12 hours), and from it a token is
 * minted for each visitor identity. Stream links carry it as `pot`.
 *
 * Why: at times (on 27/12/2026, for an afternoon) YouTube serves only the first megabyte of each song to clients
 * that don't carry it, and the player gets "403" right away. With it the whole song comes. Tested side by side on
 * the PC before shipping (tools/yt-probe/pot.ts).
 *
 * Best effort: if anything here fails the links go without it, as before.
 */

const REQUEST_KEY = "O43z0dpjhgX20SCx4KAo";
const GOOG_API_KEY = "AIzaSyDyT5W0Jh49F30Pqqtyfdf7pDLFKLJoAnw";
const GENERATE_IT = "https://www.youtube.com/api/jnn/v1/GenerateIT";
/** The same service at Google's own address, asked straight from the web view if YouTube's address gives nothing. */
const GENERATE_IT_GOOGLE = "https://jnn-pa.googleapis.com/$rpc/google.internal.waa.v1.Waa/GenerateIT";
/** Give up on a token after this long: the song shouldn't wait more for it. */
const TIMEOUT = 20_000;
/** After a failure, wait before trying again (no hammering YouTube). */
const RETRY_AFTER = 3 * 60_000;

/**
 * Android apps from fast.47 on: the check runs in a hidden web view on YouTube's own origin (MusikePoTokenPlugin.java),
 * the only place it yields a real token. In this page (below) YouTube gives just a fallback that doesn't unlock streams.
 */
const NativeMint = registerPlugin<{ mint(options: { binding: string; script: string }): Promise<{ token: string }> }>("MusikePoToken");
const nativeMint = Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("MusikePoToken");
let nativeSaid = "";
/** Minted tokens are reused for a few hours, then made again (they expire with YouTube's integrity token, ~12 h). */
let nativeSince = 0;

async function nativeToken(visitor: string): Promise<string | undefined> {
  if (Date.now() - nativeSince > 6 * 3600_000) {
    tokens.clear();
    nativeSince = Date.now();
  }
  const known = tokens.get(visitor);
  if (known) return known;
  if (Date.now() - failedAt < RETRY_AFTER) return undefined;
  try {
    const { token } = await NativeMint.mint({ binding: visitor, script: mintScript });
    if (tokens.size > 20) tokens.clear();
    tokens.set(visitor, token);
    if (nativeSaid !== "ok") logPlayer("token antirrobô do YouTube gerado (na página do YouTube)");
    nativeSaid = "ok";
    return token;
  } catch (e) {
    failedAt = Date.now();
    logPlayer(`token antirrobô falhou: ${(e as Error).message} (segue sem ele)`);
    nativeSaid = "";
    return undefined;
  }
}

/** The identity the hidden YouTube view presents (MusikePoTokenPlugin.java): plain Chrome. Streams it asked for are fetched with it. */
export const pageAgent = typeof navigator === "undefined" ? "" : navigator.userAgent.replace("; wv", "").replace(/Version\/\d+\.\d+ /, "");

export interface PageAudio {
  url: string;
  mime: string;
  title: string;
  duration: number;
}

let pageFailedAt = 0;
let pageSaid = "";

/**
 * A song asked for from inside the hidden YouTube view: the whole request made as a browser on youtube.com makes it.
 * Null when that isn't possible (older app, the view still runs an older script, YouTube refused): the app's own
 * request is used then.
 */
export async function pageAudio(id: string, hl: string, gl: string): Promise<PageAudio | null> {
  if (!nativeMint || Date.now() - pageFailedAt < RETRY_AFTER) return null;
  const say = (text: string) => {
    if (text !== pageSaid) logPlayer(text);
    pageSaid = text;
  };
  try {
    const version = (await NativeMint.mint({ binding: "ver", script: mintScript })).token;
    if (version !== "v5") {
      pageFailedAt = Date.now();
      say("página do YouTube: ainda com o código antigo. Feche o app por completo (tire dos recentes) e abra de novo.");
      return null;
    }
    const answer = JSON.parse((await NativeMint.mint({ binding: `play:${JSON.stringify({ id, hl, gl })}`, script: mintScript })).token) as
      | (PageAudio & { probe: (number | string)[]; mode: string; tried: string[]; error?: undefined })
      | { error: string };
    if (answer.error !== undefined) {
      pageSaid = "";
      logPlayer(`página do YouTube: ${id} recusada (${answer.error})`);
      return null;
    }
    const skipped = answer.tried.length ? `; antes: ${answer.tried.join(" | ")}` : "";
    // Every song is logged (not only changes): the log then shows which way each link came.
    pageSaid = "";
    logPlayer(`página do YouTube: ${id} ok, ${answer.mode} (teste ${answer.probe.join("/")}${skipped})`);
    return { url: answer.url, mime: answer.mime, title: answer.title, duration: answer.duration };
  } catch (e) {
    pageFailedAt = Date.now();
    say(`página do YouTube falhou: ${(e as Error).message}`);
    return null;
  }
}

/** The player was refused a link that came from the page: its identity is dropped, the next request gets a new one. */
export function dropPageIdentity() {
  if (!nativeMint) return;
  void NativeMint.mint({ binding: "drop", script: mintScript }).then(
    () => logPlayer("página do YouTube: identidade descartada (o player levou 403)"),
    () => undefined,
  );
}

type Minter = { mintAsWebsafeString(binding: string): Promise<string> };
/** The parts of a youtubei.js session used here. */
interface Session {
  session: { context: { client: { visitorData?: string } } };
  getAttestationChallenge(engagementType: "ENGAGEMENT_TYPE_UNBOUND"): Promise<unknown>;
}

let minter: { mint: Minter; expires: number } | null = null;
let making: Promise<Minter | null> | null = null;
let failedAt = 0;
const tokens = new Map<string, string>();

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("could not load YouTube's check"));
    document.head.appendChild(s);
  });
}

function withTimeout<T>(job: Promise<T>): Promise<T> {
  return Promise.race([job, new Promise<T>((_, reject) => setTimeout(() => reject(new Error("took too long")), TIMEOUT))]);
}

async function makeMinter(yt: Session): Promise<Minter> {
  const [{ BotGuardClient }, { WebPoMinter }] = await Promise.all([import("bgutils-js/botguard"), import("bgutils-js/webpo")]);
  const challenge = (await yt.getAttestationChallenge("ENGAGEMENT_TYPE_UNBOUND")) as unknown as {
    bg_challenge?: { program: string; global_name: string; interpreter_url: { private_do_not_access_or_else_trusted_resource_url_wrapped_value: string } };
  };
  const bg = challenge.bg_challenge;
  if (!bg) throw new Error("no check from YouTube");
  const src = bg.interpreter_url.private_do_not_access_or_else_trusted_resource_url_wrapped_value;
  await loadScript(src.startsWith("//") ? `https:${src}` : src);
  const botguard = await BotGuardClient.create({ program: bg.program, globalName: bg.global_name, globalObject: globalThis });
  const webPoSignalOutput: unknown[] = [];
  const snapshot = await botguard.snapshot({ webPoSignalOutput } as never);
  let answer: [string, number?];
  try {
    answer = await integrityToken(snapshot);
  } catch (e) {
    if (!(e instanceof Fallback)) throw e;
    const fallback = e.token;
    const seconds = e.seconds > 0 ? e.seconds : 6 * 3600;
    const mint: Minter = { mintAsWebsafeString: async () => fallback };
    minter = { mint, expires: Date.now() + seconds * 1000 - 10 * 60_000 };
    tokens.clear();
    logPlayer(`YouTube não confiou na verificação deste aparelho: usando o token reserva dele (vale ${Math.round(seconds / 3600)} h)`);
    return mint;
  }
  const mint = (await WebPoMinter.create({ integrityToken: answer[0] } as never, webPoSignalOutput as never)) as Minter;
  // Its lifetime in seconds (about 12 hours); renewed a little early.
  const seconds = typeof answer[1] === "number" && answer[1] > 0 ? answer[1] : 6 * 3600;
  minter = { mint, expires: Date.now() + seconds * 1000 - 10 * 60_000 };
  tokens.clear();
  logPlayer(`token antirrobô do YouTube gerado (vale ${Math.round(seconds / 3600)} h)`);
  return mint;
}

/**
 * Trades BotGuard's answer for the integrity token. The request has to look like it comes from the browser that ran
 * the check (this web view): its own User-Agent, from YouTube's page. Two routes; the reason for a failure is kept.
 */
/** YouTube didn't trust the check and gave its fallback token instead (used as the token directly). */
class Fallback extends Error {
  constructor(
    readonly token: string,
    readonly seconds: number,
  ) {
    super("fallback token");
  }
}

async function integrityToken(snapshot: string): Promise<[string, number?]> {
  const body = JSON.stringify([REQUEST_KEY, snapshot]);
  const headers = { "content-type": "application/json+protobuf", "x-goog-api-key": GOOG_API_KEY, "x-user-agent": "grpc-web-javascript/0.1" };
  const tried: string[] = [];
  const attempts: [string, () => Promise<Response>][] = [
    [
      "youtube",
      () =>
        (config.fetch ?? fetch)(GENERATE_IT, {
          method: "POST",
          headers: { ...headers, "user-agent": navigator.userAgent, origin: "https://www.youtube.com", referer: "https://www.youtube.com/" },
          body,
        }),
    ],
    ["google", () => fetch(GENERATE_IT_GOOGLE, { method: "POST", headers, body, credentials: "omit" })],
  ];
  for (const [name, attempt] of attempts) {
    try {
      const res = await attempt();
      const text = await res.text();
      let answer: unknown;
      try {
        answer = JSON.parse(text);
      } catch {
        answer = null;
      }
      if (res.ok && Array.isArray(answer) && typeof answer[0] === "string" && answer[0]) return answer as [string, number?];
      // [integrity token, lifetime, refresh threshold, fallback token]: when the check isn't trusted, only the last
      // comes. YouTube's own player then uses that one as its token as-is: so do we.
      if (res.ok && Array.isArray(answer) && typeof answer[3] === "string" && answer[3]) {
        throw new Fallback(answer[3], typeof answer[1] === "number" ? answer[1] : 0);
      }
      tried.push(`${name} ${res.status} ${text.slice(0, 80)}`);
    } catch (e) {
      if (e instanceof Fallback) throw e;
      tried.push(`${name} ${(e as Error).message.slice(0, 60)}`);
    }
  }
  throw new Error(`no integrity token (snapshot ${snapshot.length} chars; ${tried.join(" | ")})`);
}

/** The token for this session's visitor identity, or undefined if it can't be made now. */
export async function sessionPoToken(yt: Session): Promise<string | undefined> {
  const visitor = yt.session.context.client.visitorData;
  if (!visitor || typeof document === "undefined") return undefined;
  if (nativeMint) return nativeToken(visitor);
  const known = tokens.get(visitor);
  if (known && minter && minter.expires > Date.now()) return known;
  let mint = minter && minter.expires > Date.now() ? minter.mint : null;
  if (!mint) {
    if (Date.now() - failedAt < RETRY_AFTER) return undefined;
    making ??= withTimeout(makeMinter(yt))
      .catch((e: Error) => {
        failedAt = Date.now();
        logPlayer(`token antirrobô falhou: ${e.message} (segue sem ele)`);
        return null;
      })
      .finally(() => {
        making = null;
      });
    mint = await making;
    if (!mint) return undefined;
  }
  try {
    const token = await mint.mintAsWebsafeString(visitor);
    tokens.set(visitor, token);
    return token;
  } catch {
    return undefined;
  }
}
