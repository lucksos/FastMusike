import { Capacitor, registerPlugin } from "@capacitor/core";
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

const androidIdentify: IdentifyBackend = {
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

export const identify =
  Capacitor.getPlatform() === "android" ? androidIdentify : null;
