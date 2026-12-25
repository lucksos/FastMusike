// Which YouTube clients still give playable audio, for each version of youtubei.js tested (see yt-probe.yml).
// For every client: does YouTube answer "OK", how many audio-only formats come with a plain URL, and does that URL
// really serve data (the start, and further in: some clients only get the first megabyte without a PO token).
import { Innertube } from "youtubei.js";

const VERSION = process.env.YTJS_VERSION ?? "?";
const IDS = (process.env.IDS ?? "kJQP7kiw5Fk,fJ9rUzIMcZQ,lYBUbBu4W08").split(",");
const CLIENTS = ["VISIONOS", "ANDROID_VR", "IOS", "ANDROID", "MWEB", "WEB", "WEB_EMBEDDED", "TV", "TV_SIMPLY", "TV_EMBEDDED", "YTMUSIC_ANDROID", "MUSIC"];

async function range(url, from, to) {
  try {
    const r = await fetch(url, { headers: { range: `bytes=${from}-${to}` } });
    await r.body?.cancel();
    return r.status;
  } catch (e) {
    return `ERR ${e.message}`;
  }
}

const yt = await Innertube.create({ retrieve_player: false, lang: "pt", location: "BR" });
console.log(`youtubei.js ${VERSION}`);
for (const id of IDS) {
  console.log(`\n== ${id}`);
  for (const client of CLIENTS) {
    let line = `${client.padEnd(16)} `;
    try {
      const info = await yt.getBasicInfo(id, { client });
      const st = info.playability_status;
      line += `${st?.status ?? "?"}`;
      if (st?.status && st.status !== "OK") line += ` (${String(st.reason ?? "").slice(0, 70)})`;
      const audio = [...(info.streaming_data?.adaptive_formats ?? []), ...(info.streaming_data?.formats ?? [])].filter(
        (f) => f.has_audio && !f.has_video,
      );
      const withUrl = audio.filter((f) => typeof f.url === "string");
      line += ` | audio ${audio.length}, with url ${withUrl.length}`;
      const best = withUrl.find((f) => f.mime_type?.startsWith("audio/mp4")) ?? withUrl[0];
      if (best) line += ` | start ${await range(best.url, 0, 1023)} | 2MB ${await range(best.url, 2_000_000, 2_001_023)}`;
    } catch (e) {
      line += `ERROR ${String(e.message).slice(0, 100)}`;
    }
    console.log(line);
  }
}
