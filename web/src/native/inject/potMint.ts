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

(globalThis as unknown as { __fmMint: (binding: string) => Promise<string> }).__fmMint = async (binding) => {
  if (!minter || Date.now() > expires) {
    minter = make().catch((e) => {
      minter = null;
      throw e;
    });
  }
  return (await minter).mintAsWebsafeString(binding);
};
