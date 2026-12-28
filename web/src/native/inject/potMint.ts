/**
 * Runs inside a hidden web view opened on www.youtube.com (MusikePoTokenPlugin.java), not in the app's own page:
 * YouTube's BotGuard check only yields a real integrity token on YouTube's own origin (in the app's page it gives
 * just the fallback, which doesn't unlock streams). Built into potMint.inject.js (see the header there).
 */
import { BotGuardClient, getChallenge } from "bgutils-js/botguard";
import { WebPoMinter } from "bgutils-js/webpo";

const REQUEST_KEY = "O43z0dpjhgX20SCx4KAo";
const GOOG_API_KEY = "AIzaSyDyT5W0Jh49F30Pqqtyfdf7pDLFKLJoAnw";
const HEADERS = { "content-type": "application/json+protobuf", "x-goog-api-key": GOOG_API_KEY, "x-user-agent": "grpc-web-javascript/0.1" };

type Minter = { mintAsWebsafeString(binding: string): Promise<string> };
let minter: Promise<Minter> | null = null;
let expires = 0;

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("could not load YouTube's check"));
    document.head.appendChild(s);
  });
}

async function make(): Promise<Minter> {
  const challenge = await getChallenge({
    requestKey: REQUEST_KEY,
    useYouTubeAPI: true,
    fetchFunction: (url, init) => fetch(url as string, { method: "POST", headers: HEADERS, body: (init as RequestInit).body }),
  });
  const js = challenge.interpreterJavascript?.privateDoNotAccessOrElseSafeScriptWrappedValue;
  const url = challenge.interpreterUrl?.privateDoNotAccessOrElseTrustedResourceUrlWrappedValue;
  if (js) new Function(js)();
  else if (url) await loadScript(url.startsWith("//") ? `https:${url}` : url);
  else throw new Error("no check from YouTube");
  if (!challenge.program || !challenge.globalName) throw new Error("incomplete check from YouTube");
  const botguard = await BotGuardClient.create({ program: challenge.program, globalName: challenge.globalName, globalObject: globalThis });
  const webPoSignalOutput: unknown[] = [];
  const snapshot = await botguard.snapshot({ webPoSignalOutput } as never);
  const res = await fetch("/api/jnn/v1/GenerateIT", { method: "POST", headers: HEADERS, body: JSON.stringify([REQUEST_KEY, snapshot]) });
  const answer = (await res.json()) as unknown[];
  if (typeof answer?.[0] !== "string" || !answer[0]) {
    throw new Error(`no integrity token (${res.status}${typeof answer?.[3] === "string" ? ", only the fallback" : ""})`);
  }
  const seconds = typeof answer[1] === "number" && answer[1] > 0 ? answer[1] : 6 * 3600;
  expires = Date.now() + seconds * 1000 - 10 * 60_000;
  return (await WebPoMinter.create({ integrityToken: answer[0] } as never, webPoSignalOutput as never)) as Minter;
}

function getMinter(): Promise<Minter> {
  if (!minter || Date.now() > expires) {
    minter = make().catch((e) => {
      minter = null;
      throw e;
    });
  }
  return minter;
}

// ---- Asking for a song from here ---------------------------------------------------------------------------------
// The whole request made the way a browser on youtube.com makes it (this view's own network stack and identity),
// which is what kept working on the PC while the app's own requests got "403" on every link.

let visitor: { value: string; at: number } | null = null;

async function visitorData(): Promise<string> {
  if (visitor && Date.now() - visitor.at < 3600_000) return visitor.value;
  const text = await (await fetch("/sw.js_data", { credentials: "omit", cache: "no-store" })).text();
  const value = JSON.parse(text.replace(/^\)\]\}'/, ""))?.[0]?.[2]?.[0]?.[0]?.[13];
  if (typeof value !== "string" || !value) throw new Error("no visitor identity");
  visitor = { value, at: Date.now() };
  return value;
}

/** The answer's status only (the download is dropped at once). "E": no answer, even on a second try. */
async function status(url: string, range?: string): Promise<number | string> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const stop = new AbortController();
    try {
      const res = await fetch(url, { credentials: "omit", signal: stop.signal, headers: range ? { Range: range } : {} });
      stop.abort();
      return res.status;
    } catch {
      await new Promise((r) => setTimeout(r, 400));
    }
  }
  return "E";
}

/**
 * How many visitor identities to try for one song. Measured on 28/12/2026 with 8 fresh identities, same network, same
 * minute: YouTube served one of them only the first megabyte of every song, with or without tokens, and the other
 * seven whole songs, with or without tokens. So it's the identity that decides: a link is tested (the start and a
 * piece after the first megabyte), and when the test fails the identity is dropped and a new one is asked for.
 */
const IDENTITIES = 4;
const CLIENT = { clientName: "VISIONOS", clientVersion: "1.02", deviceMake: "Apple", deviceModel: "RealityDevice17,1", osName: "visionOS", osVersion: "26.5.23O471" };

async function play(arg: string) {
  const { id, hl, gl } = JSON.parse(arg) as { id: string; hl: string; gl: string };
  const mint = await getMinter();
  const content = await mint.mintAsWebsafeString(id);
  const tried: string[] = [];
  for (let attempt = 1; attempt <= IDENTITIES; attempt++) {
    try {
      const visitorId = await visitorData();
      const session = await mint.mintAsWebsafeString(visitorId);
      const res = await fetch("/youtubei/v1/player?prettyPrint=false", {
        method: "POST",
        credentials: "omit",
        headers: { "content-type": "application/json", "x-goog-visitor-id": visitorId },
        body: JSON.stringify({
          context: { client: { ...CLIENT, hl, gl, visitorData: visitorId } },
          videoId: id,
          contentCheckOk: true,
          racyCheckOk: true,
          serviceIntegrityDimensions: { poToken: content },
        }),
      });
      const info = await res.json();
      const state = info?.playabilityStatus?.status;
      if (state !== "OK") {
        visitor = null;
        tried.push(String(info?.playabilityStatus?.reason || state || res.status).slice(0, 60));
        // "Unavailable" and the like are about the song, not about who asks: no point in another identity.
        if (state !== "LOGIN_REQUIRED" && state !== "UNPLAYABLE") break;
        continue;
      }
      type Format = { url?: string; mimeType?: string; bitrate?: number; contentLength?: string };
      const best = ((info.streamingData?.adaptiveFormats ?? []) as Format[])
        .filter((f) => f.url && f.mimeType?.startsWith("audio/"))
        .sort((a, b) => Number(b.mimeType!.startsWith("audio/mp4")) - Number(a.mimeType!.startsWith("audio/mp4")) || (b.bitrate ?? 0) - (a.bitrate ?? 0))[0];
      if (!best?.url) {
        tried.push("no plain audio link");
        break;
      }
      const url = `${best.url}&pot=${encodeURIComponent(session)}`;
      const length = Number(best.contentLength) || 0;
      const later = length > 1_200_000 ? "1100000-1101023" : `${Math.max(0, length - 1024)}-${Math.max(0, length - 1)}`;
      // The start, a piece after the first megabyte, and the request the player itself makes (the whole file).
      const probe = [await status(`${url}&range=0-1023`), await status(`${url}&range=${later}`), await status(url, "bytes=0-")];
      // Refused = YouTube answered something other than "here it is". No answer at all ("E") is the network, not a
      // refusal: it only counts when not even the start came.
      const refused = probe.some((p) => typeof p === "number" && p !== 200 && p !== 206);
      if (refused || probe[0] === "E") {
        visitor = null; // this identity only gets the start of each song: a new one next
        tried.push(`link test ${probe.join("/")}`);
        continue;
      }
      return {
        url,
        mime: best.mimeType!.startsWith("audio/webm") ? "audio/webm" : "audio/mp4",
        title: String(info.videoDetails?.title ?? ""),
        duration: Number(info.videoDetails?.lengthSeconds) || 0,
        probe,
        mode: attempt === 1 ? "VISIONOS" : `VISIONOS, identidade nº ${attempt}`,
        tried,
      };
    } catch (e) {
      visitor = null;
      tried.push(String((e as Error).message).slice(0, 60));
    }
  }
  return { error: tried.join(" | ") };
}

let line: Promise<unknown> = Promise.resolve();

(globalThis as unknown as { __fmMint: (binding: string) => Promise<string> }).__fmMint = async (binding) => {
  if (binding === "ver") return "v5";
  // The player was refused a link from the current identity: the next song asks with a new one.
  if (binding === "drop") {
    visitor = null;
    return "ok";
  }
  if (binding.startsWith("visitor:")) {
    visitor = { value: binding.slice(8), at: Date.now() };
    return "ok";
  }
  if (binding.startsWith("play:")) {
    // One song at a time: the player asks for the next ten at once, and a burst of requests is what a robot looks like.
    const mine = line.then(() => play(binding.slice(5)));
    line = mine.catch(() => undefined);
    return JSON.stringify(await mine);
  }
  return (await getMinter()).mintAsWebsafeString(binding);
};
