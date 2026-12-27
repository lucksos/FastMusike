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
  const text = await (await fetch("/sw.js_data", { credentials: "omit" })).text();
  const value = JSON.parse(text.replace(/^\)\]\}'/, ""))?.[0]?.[2]?.[0]?.[0]?.[13];
  if (typeof value !== "string" || !value) throw new Error("no visitor identity");
  visitor = { value, at: Date.now() };
  return value;
}

async function status(url: string): Promise<number | string> {
  const stop = new AbortController();
  try {
    const res = await fetch(url, { credentials: "omit", signal: stop.signal });
    stop.abort();
    return res.status;
  } catch {
    return "E";
  }
}

/**
 * The ways of asking, in order. Each is only used if its link passes the test (the start and a piece after the first
 * megabyte both answer 200), so a way YouTube closes is skipped by itself and the next one is tried.
 */
const MODES: { name: string; client: Record<string, string> }[] = [
  {
    name: "VISIONOS",
    client: { clientName: "VISIONOS", clientVersion: "1.02", deviceMake: "Apple", deviceModel: "RealityDevice17,1", osName: "visionOS", osVersion: "26.5.23O471" },
  },
  { name: "TV_SIMPLY", client: { clientName: "TVHTML5_SIMPLY", clientVersion: "1.0" } },
];

async function play(arg: string) {
  const { id, hl, gl } = JSON.parse(arg) as { id: string; hl: string; gl: string };
  const visitorId = await visitorData();
  const mint = await getMinter();
  const [session, content] = await Promise.all([mint.mintAsWebsafeString(visitorId), mint.mintAsWebsafeString(id)]);
  const tried: string[] = [];
  for (const mode of MODES) {
    try {
      const res = await fetch("/youtubei/v1/player?prettyPrint=false", {
        method: "POST",
        credentials: "omit",
        headers: { "content-type": "application/json", "x-goog-visitor-id": visitorId },
        body: JSON.stringify({
          context: { client: { ...mode.client, hl, gl, visitorData: visitorId } },
          videoId: id,
          contentCheckOk: true,
          racyCheckOk: true,
          serviceIntegrityDimensions: { poToken: content },
        }),
      });
      const info = await res.json();
      const state = info?.playabilityStatus?.status;
      if (state !== "OK") {
        tried.push(`${mode.name}: ${String(info?.playabilityStatus?.reason || state || res.status).slice(0, 60)}`);
        continue;
      }
      type Format = { url?: string; mimeType?: string; bitrate?: number; contentLength?: string };
      const best = ((info.streamingData?.adaptiveFormats ?? []) as Format[])
        .filter((f) => f.url && f.mimeType?.startsWith("audio/"))
        .sort((a, b) => Number(b.mimeType!.startsWith("audio/mp4")) - Number(a.mimeType!.startsWith("audio/mp4")) || (b.bitrate ?? 0) - (a.bitrate ?? 0))[0];
      if (!best?.url) {
        tried.push(`${mode.name}: no plain audio link`);
        continue;
      }
      const url = `${best.url}&pot=${encodeURIComponent(session)}`;
      const length = Number(best.contentLength) || 0;
      const later = length > 1_200_000 ? "1100000-1101023" : `${Math.max(0, length - 1024)}-${Math.max(0, length - 1)}`;
      const probe = [await status(`${url}&range=0-1023`), await status(`${url}&range=${later}`)];
      if (probe[0] !== 200 || probe[1] !== 200) {
        tried.push(`${mode.name}: link test ${probe.join("/")}`);
        continue;
      }
      return {
        url,
        mime: best.mimeType!.startsWith("audio/webm") ? "audio/webm" : "audio/mp4",
        title: String(info.videoDetails?.title ?? ""),
        duration: Number(info.videoDetails?.lengthSeconds) || 0,
        probe,
        mode: mode.name,
        tried,
      };
    } catch (e) {
      tried.push(`${mode.name}: ${String((e as Error).message).slice(0, 60)}`);
    }
  }
  visitor = null; // an identity nothing worked with isn't reused
  return { error: tried.join(" | ") };
}

(globalThis as unknown as { __fmMint: (binding: string) => Promise<string> }).__fmMint = async (binding) => {
  if (binding === "ver") return "v3";
  if (binding.startsWith("play:")) return JSON.stringify(await play(binding.slice(5)));
  return (await getMinter()).mintAsWebsafeString(binding);
};
