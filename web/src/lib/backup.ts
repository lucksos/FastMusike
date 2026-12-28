import { getLang, getT, isLang, useI18n } from "../i18n";
import { localPlayer, usePlayer } from "../player/player";
import { cleanAppearance, currentAppearance, useAppearance, type Appearance } from "../stores/appearance";
import { useLibrary } from "../stores/library";
import { useIdentify } from "../stores/identify";
import { useOffline } from "../stores/offline";
import { useUi } from "../stores/ui";
import { api, saveFile, type IdentifiedSong, type ImportResult } from "./api";
import type { Library, Track } from "./types";

/**
 * Portable backup of a Musike instance: the library plus a few preferences.
 * Version 1 is read by every Musike from this release on; bump `version` only for breaking changes.
 */
export interface Backup {
  format: "musike-backup";
  version: 1;
  exportedAt: string;
  app: string;
  library: Library;
  /**
   * FastMusike: the songs that were kept on the phone for offline listening (not the audio itself), so a restore
   * on another phone can download them again. Other Musike versions ignore it.
   */
  offline?: Track[];
  /** FastMusike: songs identified by listening (Shazam). Other Musike versions ignore it. */
  identified?: IdentifiedSong[];
  settings?: {
    theme?: "dark" | "light";
    lang?: string;
    appearance?: Partial<Appearance>;
    preferVideo?: boolean;
    quality?: "sd" | "hd";
    autoRadio?: boolean;
    volume?: number;
  };
}

const offlineTracks = (): Track[] =>
  Object.values(useOffline.getState().entries)
    .sort((a, b) => b.at - a.at)
    .map((e) => e.track);

/** The downloaded songs listed in a backup that aren't on this phone (only where offline songs exist). */
export function missingOffline(backup: Backup): Track[] {
  const { available, entries } = useOffline.getState();
  if (!available || !Array.isArray(backup.offline)) return [];
  return backup.offline.filter((t) => t && typeof t.id === "string" && typeof t.title === "string" && !entries[t.id]);
}

export async function createBackup(): Promise<Backup> {
  const library = await api.library();
  const p = localPlayer();
  return {
    format: "musike-backup",
    version: 1,
    exportedAt: new Date().toISOString(),
    app: `Musike ${__APP_VERSION__}`,
    library: { favorites: library.favorites, playlists: library.playlists, history: library.history },
    ...(offlineTracks().length ? { offline: offlineTracks() } : {}),
    ...(useIdentify.getState().history.length ? { identified: useIdentify.getState().history } : {}),
    settings: {
      theme: useUi.getState().theme,
      lang: getLang(),
      appearance: currentAppearance(),
      preferVideo: p.preferVideo,
      quality: p.quality,
      autoRadio: p.autoRadio,
      volume: p.volume,
    },
  };
}

/** Saves the backup as a file: a download in browsers, "Save as" on desktop and Android. False when cancelled. */
export function downloadBackup(backup: Backup): Promise<boolean> {
  return saveFile(`musike-backup-${backup.exportedAt.slice(0, 10)}.musike.json`, JSON.stringify(backup, null, 2));
}

export async function readBackup(file: File): Promise<Backup> {
  let data: Partial<Backup>;
  try {
    data = JSON.parse(await file.text()) as Partial<Backup>;
  } catch {
    throw new Error(getT().backup.unreadable);
  }
  if (data?.format !== "musike-backup" || !data.library) throw new Error(getT().backup.notBackup);
  if (typeof data.version !== "number" || data.version > 1) {
    throw new Error(getT().backup.newer);
  }
  return data as Backup;
}

export function summarize(backup: Backup) {
  const lib = backup.library;
  const offline = Array.isArray(backup.offline) ? backup.offline.length : 0;
  const playlists = Array.isArray(lib.playlists) ? lib.playlists : [];
  return {
    playlists: playlists.length,
    playlistTracks: playlists.reduce((n, p) => n + (Array.isArray(p.tracks) ? p.tracks.length : 0), 0),
    favorites: Array.isArray(lib.favorites) ? lib.favorites.length : 0,
    history: Array.isArray(lib.history) ? lib.history.length : 0,
    offline,
    exportedAt: new Date(backup.exportedAt),
  };
}

export async function restoreBackup(backup: Backup, mode: "merge" | "replace", applySettings: boolean): Promise<ImportResult> {
  const result = await api.importLibrary(backup, mode);
  if (Array.isArray(backup.identified)) useIdentify.getState().merge(backup.identified);
  const s = backup.settings;
  if (applySettings && s) {
    const player = usePlayer.getState();
    if (s.theme === "dark" || s.theme === "light") useUi.getState().setTheme(s.theme);
    if (isLang(s.lang)) useI18n.getState().setLang(s.lang);
    // How fast this device is has nothing to do with the one the backup came from: keep the local choice.
    if (s.appearance && typeof s.appearance === "object") {
      useAppearance.getState().set({ ...cleanAppearance(s.appearance), performance: useAppearance.getState().performance });
    }
    if (typeof s.autoRadio === "boolean") player.setAutoRadio(s.autoRadio);
    if (typeof s.volume === "number") player.setVolume(s.volume);
    if (s.quality === "sd" || s.quality === "hd") player.setQuality(s.quality);
    if (typeof s.preferVideo === "boolean") player.setPreferVideo(s.preferVideo);
  }
  await useLibrary.getState().load();
  return result;
}
