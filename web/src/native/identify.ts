import { Capacitor, CapacitorHttp, registerPlugin } from "@capacitor/core";
import { recognize, type Post } from "../../../server/src/shazam";
import { makeMicIdentify } from "../lib/micIdentify";
import type {
  IdentifiedSong,
  IdentifyBackend,
  IdentifyState,
} from "../lib/apiTypes";

/** MusikeIdentifyPlugin.java: listening and Shazam recognition happen natively (IdentifyService.java). */
const Plugin = registerPlugin<{
  start(): Promise<void>;
  cancel(): Promise<void>;
  pending(): Promise<{ matches: IdentifiedSong[] }>;
  addListener(
    event: "state",
    fn: (e: { state: IdentifyState; match?: IdentifiedSong }) => void,
  ): Promise<unknown>;
  addListener(
    event: "action",
    fn: (e: {
      action: "play" | "save" | "open";
      title?: string;
      artist?: string;
    }) => void,
  ): Promise<unknown>;
}>("MusikeIdentify");

const valid = (m: unknown): m is IdentifiedSong => {
  const v = m as Partial<IdentifiedSong> | null;
  return !!v && typeof v.title === "string" && typeof v.artist === "string";
};

const nativeIdentify: IdentifyBackend = {
  start: () => Plugin.start(),
  cancel: () => Plugin.cancel(),
  async pending() {
    const { matches } = await Plugin.pending();
    return (Array.isArray(matches) ? matches : [])
      .filter(valid)
      .map((m) => ({ ...m, at: Number(m.at) || Date.now() }));
  },
  onState(fn) {
    void Plugin.addListener("state", (e) =>
      fn(e.state, valid(e.match) ? e.match : undefined),
    );
  },
  onAction(fn) {
    void Plugin.addListener("action", (e) => {
      if (e.title && e.artist)
        fn({ action: e.action, title: e.title, artist: e.artist });
    });
  },
};

/** Android: the native recognizer (IdentifyService.java), with its Quick Settings tile. */
export const androidIdentify = Capacitor.getPlatform() === "android" ? nativeIdentify : null;

/**
 * iPhone: the microphone inside the app, the Shazam signature computed here (server/src/shazam.ts) and Shazam asked
 * through the native HTTP client (its server doesn't allow requests from a web page).
 */
export function iosIdentify(): IdentifyBackend {
  const post: Post = async (url, headers, body) => {
    const res = await CapacitorHttp.post({ url, headers, data: JSON.parse(body) as unknown, responseType: "json" });
    return { status: res.status, json: res.data as unknown };
  };
  return makeMicIdentify((pcm) => recognize(pcm, post));
}
