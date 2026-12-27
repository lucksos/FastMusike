/**
 * Runs in a browser tab on www.youtube.com (same origin, so no CORS): which YouTube clients give stream links that
 * play whole files, deciphered the way the app would. Built as one script and evaluated in the page.
 */
import { Constants, Innertube, Platform } from "youtubei.js/web";

Platform.shim.eval = async (data: { output: string }) => new Function(data.output)();

const SAMSUNG = {
  VERSION: "5.20260707",
  USER_AGENT: "Mozilla/5.0 (SMART-TV; Linux; Tizen 2.4.0) AppleWebKit/538.1 (KHTML, like Gecko) Version/2.4.0 TV Safari/538.1",
};
let samsung = false;

const plainFetch: typeof fetch = async (input, init) => {
  const req = input instanceof Request ? input : null;
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const headers = new Headers(init?.headers ?? req?.headers ?? undefined);
  let body = init?.body ?? (req && req.method !== "GET" ? await req.text() : undefined);
  if (samsung && typeof body === "string" && body.includes('"TVHTML5"')) {
    const j = JSON.parse(body);
    Object.assign(j.context.client, { deviceMake: "Samsung", deviceModel: "UKS9800", osName: "Tizen", osVersion: "2.4.0", userAgent: SAMSUNG.USER_AGENT });
    body = JSON.stringify(j);
  }
  // The page's own cookies stay out: the phone has none.
  return fetch(url, { method: init?.method ?? req?.method ?? "GET", headers, body, credentials: "omit" });
};

async function status(url: string, range?: string, header?: string): Promise<string> {
  const c = new AbortController();
  try {
    const r = await fetch(range ? `${url}&range=${range}` : url, { credentials: "omit", signal: c.signal, headers: header ? { Range: header } : {} });
    const s = r.status;
    c.abort();
    return String(s);
  } catch (e) {
    return "E";
  }
}

export async function run(ids: string[], clients: string[], opts: { visitorData?: string; tv?: { VERSION?: string; USER_AGENT?: string } } = {}) {
  const out: string[] = [];
  if (opts.tv) Object.assign(Constants.CLIENTS.TV, opts.tv);
  const yt = await Innertube.create({ retrieve_player: true, fetch: plainFetch, lang: "pt", location: "BR", visitor_data: opts.visitorData });
  out.push(`player ${yt.session.player?.player_id} sts=${yt.session.player?.signature_timestamp}`);
  const tv = { ...Constants.CLIENTS.TV };
  for (const name of clients) {
    samsung = name === "TV_SAMSUNG";
    Object.assign(Constants.CLIENTS.TV, samsung ? SAMSUNG : tv);
    const client = samsung ? "TV" : name;
    for (const id of ids) {
      try {
        const info: any = await yt.getBasicInfo(id, { client: client as never });
        const st = info.playability_status?.status;
        const f = (info.streaming_data?.adaptive_formats ?? [])
          .filter((x: any) => x.has_audio && !x.has_video && x.mime_type?.startsWith("audio/mp4"))
          .sort((a: any, b: any) => (b.bitrate ?? 0) - (a.bitrate ?? 0))[0];
        if (!f) {
          out.push(`${name} ${id}: ${st} ${(info.playability_status?.reason ?? "").slice(0, 40)}`);
          continue;
        }
        const url = await f.decipher(yt.session.player);
        const len = Number(f.content_length) || 0;
        const r = [await status(url, "0-65535"), await status(url, "1100000-1165535"), await status(url, `${Math.max(0, len - 70000)}-${len - 1}`), await status(url, undefined, "bytes=0-")];
        out.push(`${name} ${id}: ${st} len=${len} r0,r1M,end,full=${r.join(",")} c=${new URL(url).searchParams.get("c")}`);
      } catch (e) {
        out.push(`${name} ${id}: ERR ${(e as Error).message.slice(0, 80)}`);
      }
    }
  }
  Object.assign(Constants.CLIENTS.TV, tv);
  return out;
}
