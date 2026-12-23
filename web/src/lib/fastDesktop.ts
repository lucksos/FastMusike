import type { DriveBackend, IdentifiedSong, IdentifyBackend, SyncBridge, UpdateInfo, Updater } from "./apiTypes";
import { makeDrive } from "./driveRest";
import { makeMicIdentify } from "./micIdentify";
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
    platform: "windows",
  };
}

/** Identify song: the computer's microphone, recognized by the local server (POST /api/identify). */
export const desktopIdentifyBackend: IdentifyBackend | null =
  fastDesktop &&
  makeMicIdentify(async (pcm) => {
    const res = await fetch("/api/identify", {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: pcm.buffer as ArrayBuffer,
    });
    if (!res.ok) throw new Error(String(res.status));
    return ((await res.json()) as { match: Omit<IdentifiedSong, "at"> | null }).match;
  });

/** Ctrl+Alt+I anywhere in Windows (registered by the shell). */
export function onIdentifyShortcut(fn: () => void) {
  fastDesktop?.onIdentifyShortcut(fn);
}
