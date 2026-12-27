import { Innertube, Platform } from "youtubei.js/web";
import { BotGuardClient } from "bgutils-js/botguard";
import { WebPoMinter } from "bgutils-js/webpo";
import { buildURL, GOOG_API_KEY } from "bgutils-js/utils";

Platform.shim.eval = async (data: { output: string }) => new Function(data.output)();
const plainFetch: typeof fetch = async (input, init) => {
  const req = input instanceof Request ? input : null;
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const headers = new Headers(init?.headers ?? req?.headers ?? undefined);
  const body = init?.body ?? (req && req.method !== "GET" ? await req.text() : undefined);
  return fetch(url, { method: init?.method ?? req?.method ?? "GET", headers, body, credentials: "omit" });
};

async function status(url: string, range?: string, header?: string) {
  const c = new AbortController();
  try { const r = await fetch(range ? `${url}&range=${range}` : url, { credentials: "omit", signal: c.signal, headers: header ? { Range: header } : {} }); const s = r.status; c.abort(); return String(s); } catch { return "E"; }
}

function loadScript(src: string): Promise<void> {
  return new Promise((ok, fail) => { const s = document.createElement("script"); s.src = src; s.onload = () => ok(); s.onerror = () => fail(new Error("script " + src)); document.head.appendChild(s); });
}

export async function mint(yt: Innertube, out: string[]) {
  const requestKey = "O43z0dpjhgX20SCx4KAo";
  const visitorData = yt.session.context.client.visitorData!;
  const challenge: any = await yt.getAttestationChallenge("ENGAGEMENT_TYPE_UNBOUND");
  const bg = challenge.bg_challenge;
  const iurl = bg.interpreter_url.private_do_not_access_or_else_trusted_resource_url_wrapped_value;
  try { const js = await (await fetch(`https:${iurl}`)).text(); new Function(js)(); out.push("interpreter via fetch"); }
  catch { await loadScript(`https:${iurl}`); out.push("interpreter via script"); }
  const botguard = await BotGuardClient.create({ program: bg.program, globalName: bg.global_name, globalObject: globalThis });
  const webPoSignalOutput: any[] = [];
  const bgResponse = await botguard.snapshot({ webPoSignalOutput });
  const it = await fetch(buildURL("GenerateIT", true), {
    method: "POST", credentials: "omit",
    headers: { "content-type": "application/json+protobuf", "x-goog-api-key": GOOG_API_KEY, "x-user-agent": "grpc-web-javascript/0.1" },
    body: JSON.stringify([requestKey, bgResponse]),
  });
  const itj = await it.json();
  out.push(`GenerateIT ${it.status} ttl=${itj[1]}`);
  const minter = await WebPoMinter.create({ integrityToken: itj[0] }, webPoSignalOutput);
  return { minter, visitorData, session: await minter.mintAsWebsafeString(visitorData) };
}

export async function run(ids: string[], clients: string[]) {
  const out: string[] = [];
  const base = await Innertube.create({ retrieve_player: false, fetch: plainFetch, lang: "pt", location: "BR" });
  const { minter, visitorData, session } = await mint(base, out);
  out.push(`session pot ${session.length} chars`);
  const yt = await Innertube.create({ retrieve_player: true, fetch: plainFetch, lang: "pt", location: "BR", visitor_data: visitorData, po_token: session });
  for (const name of clients) for (const id of ids) {
    try {
      const content = await minter.mintAsWebsafeString(id);
      const info: any = await yt.getBasicInfo(id, { client: name as never, po_token: content });
      const f = (info.streaming_data?.adaptive_formats ?? []).filter((x: any) => x.has_audio && !x.has_video && x.mime_type?.startsWith("audio/mp4")).sort((a: any, b: any) => (b.bitrate ?? 0) - (a.bitrate ?? 0))[0];
      if (!f) { out.push(`${name} ${id}: ${info.playability_status?.status} ${(info.playability_status?.reason ?? "").slice(0, 40)}`); continue; }
      const url = await f.decipher(yt.session.player);
      const len = Number(f.content_length) || 0;
      const r = [await status(url, "0-65535"), await status(url, "1100000-1165535"), await status(url, `${Math.max(0, len - 70000)}-${len - 1}`), await status(url, undefined, "bytes=0-")];
      out.push(`${name} ${id}: len=${len} r0,r1M,end,full=${r.join(",")} pot=${new URL(url).searchParams.has("pot")}`);
    } catch (e) { out.push(`${name} ${id}: ERR ${(e as Error).message.slice(0, 90)}`); }
  }
  return out;
}

export async function tokens() {
  const out: string[] = [];
  const base = await Innertube.create({ retrieve_player: false, fetch: plainFetch, lang: "pt", location: "BR" });
  const { minter, visitorData, session } = await mint(base, out);
  return { visitorData, session, minter, out };
}
