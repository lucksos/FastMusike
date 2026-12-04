import type {
  DriveBackend,
  IdentifiedSong,
  IdentifyBackend,
  IdentifyState,
  SyncBridge,
  UpdateInfo,
  Updater,
} from "./apiTypes";
import { makeDrive } from "./driveRest";
import type { Library, Playlist, Track } from "./types";

/**
 * FastMusike on Windows: what the desktop shell (desktop/src/preload.ts) adds to the web app. The same features as
 * on Android, done the desktop way: Google sign-in in the browser, self-update with the Windows installer, Identify
 * song through the computer's microphone (recognized by the local server, POST /api/identify).
 */
interface FastDesktop {
  googleReady: boolean;
  googleConfigured(): Promise<boolean>;
  googleToken(interactive: boolean): Promise<string>;
  googleSignOut(): Promise<void>;
  deviceName(): Promise<string>;
  updateInstalled(): Promise<{ version: string; code: number }>;
  updateCheck(): Promise<UpdateInfo | null>;
  updateDownload(info: UpdateInfo, onProgress: (fraction: number) => void): Promise<string>;
  updateInstall(path: string): Promise<{ needsPermission: boolean }>;
  updateInBrowser(url: string): Promise<void>;
  onIdentifyShortcut(fn: () => void): void;
}

export const fastDesktop = (globalThis as { fastmusikeDesktop?: FastDesktop }).fastmusikeDesktop ?? null;

export const desktopUpdater: Updater | null = fastDesktop && {
  installed: () => fastDesktop.updateInstalled(),
  check: () => fastDesktop.updateCheck(),
  download: (info, onProgress) => fastDesktop.updateDownload(info, onProgress),
  install: (path) => fastDesktop.updateInstall(path),
  openInBrowser: (info) => fastDesktop.updateInBrowser(info.url),
};

/** Drive through the shell's Google sign-in. Offered only when the build carries the Google client (see google.ts). */
export const desktopDrive: DriveBackend | null = fastDesktop?.googleReady
  ? makeDrive({
      token: async (interactive) => {
        if (!(await fastDesktop.googleConfigured())) throw new Error("Google Drive isn't set up in this build.");
        return fastDesktop.googleToken(interactive);
      },
      signOut: () => fastDesktop.googleSignOut(),
    })
  : null;

/** The library through the local server: replacing keeps the history, like on the phone. */
export function makeDesktopSync(server: {
  library(): Promise<Library>;
  importLibrary(backup: unknown, mode: "merge" | "replace"): Promise<unknown>;
}): SyncBridge | null {
  if (!fastDesktop) return null;
  return {
    read: async () => {
      const lib = await server.library();
      return { favorites: lib.favorites, playlists: lib.playlists };
    },
    replace: async (favorites: Track[], playlists: Playlist[]) => {
      const lib = await server.library();
      await server.importLibrary(
        { format: "musike-backup", version: 1, exportedAt: new Date().toISOString(), library: { favorites, playlists, history: lib.history } },
        "replace",
      );
    },
    deviceName: () => fastDesktop.deviceName(),
  };
}

// ── Identify song through the microphone ───────────────────────────────────────────────────────────────────────

const RATE = 16000;
/** Asks Shazam after this many seconds of listening, with everything heard so far (as on the phone). */
const ASK_AT = [4, 8, 12];

function desktopIdentify(shell: FastDesktop): IdentifyBackend {
  const listeners: ((state: IdentifyState, match?: IdentifiedSong) => void)[] = [];
  const found: IdentifiedSong[] = [];
  let run = 0;
  let stop: () => void = () => {};
  const emit = (state: IdentifyState, match?: IdentifiedSong) => listeners.forEach((fn) => fn(state, match));

  return {
    async start() {
      stop();
      const id = ++run;
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          // The song as the microphone hears it: no voice processing, which would cut the music.
          audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        });
      } catch (e) {
        throw Object.assign(new Error((e as Error).message), {
          code: (e as DOMException).name === "NotAllowedError" ? "permission" : "error",
        });
      }
      const ctx = new AudioContext({ sampleRate: RATE });
      const source = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      const pcm = new Int16Array(RATE * ASK_AT[ASK_AT.length - 1]!);
      let length = 0;
      proc.onaudioprocess = (e) => {
        const input = e.inputBuffer.getChannelData(0);
        for (let i = 0; i < input.length && length < pcm.length; i++) pcm[length++] = Math.max(-1, Math.min(1, input[i]!)) * 32767;
      };
      source.connect(proc);
      proc.connect(ctx.destination);
      stop = () => {
        proc.onaudioprocess = null;
        source.disconnect();
        proc.disconnect();
        stream.getTracks().forEach((t) => t.stop());
        void ctx.close().catch(() => {});
        stop = () => {};
      };
      emit("listening");

      for (const seconds of ASK_AT) {
        while (id === run && length < seconds * RATE) await new Promise((r) => setTimeout(r, 100));
        if (id !== run) return;
        emit("trying");
        try {
          const res = await fetch("/api/identify", {
            method: "POST",
            headers: { "Content-Type": "application/octet-stream" },
            body: pcm.slice(0, length).buffer,
          });
          if (id !== run) return;
          if (!res.ok) throw new Error(String(res.status));
          const { match } = (await res.json()) as { match: Omit<IdentifiedSong, "at"> | null };
          if (match) {
            const song: IdentifiedSong = { ...match, at: Date.now() };
            found.push(song);
            stop();
            emit("matched", song);
            return;
          }
          emit("listening");
        } catch {
          if (id !== run) return;
          stop();
          emit("error");
          return;
        }
      }
      stop();
      emit("nomatch");
    },
    async cancel() {
      run++;
      stop();
      emit("cancelled");
    },
    async pending() {
      return found.splice(0);
    },
    onState(fn) {
      listeners.push(fn);
    },
    onAction() {
      // No notifications or cards outside the app on the computer: the global shortcut opens the app instead.
      void shell;
    },
  };
}

export const desktopIdentifyBackend: IdentifyBackend | null = fastDesktop && desktopIdentify(fastDesktop);

/** Ctrl+Alt+I anywhere in Windows (registered by the shell). */
export function onIdentifyShortcut(fn: () => void) {
  fastDesktop?.onIdentifyShortcut(fn);
}
