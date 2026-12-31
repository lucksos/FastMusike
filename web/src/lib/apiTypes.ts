import type { AlbumCard, AlbumPage, ArtistPage, Genre, GenreArtist, GenrePage, Library, Playlist, Track } from "./types";

/**
 * What the app needs from a backend. The web app and the desktop app talk to the Musike server over HTTP
 * (lib/api.ts); the Android app does the same work on the phone (native/api.ts). The build picks one.
 */

export type ErrorCode = "tool_missing" | "maybe_outdated" | "bot_check";

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: ErrorCode) {
    super(message);
  }
}

export type Channel = "stable" | "nightly";

export interface ImportResult {
  playlistsAdded: number;
  playlistsMerged: number;
  tracksAdded: number;
  favoritesAdded: number;
}

export interface SystemJob {
  kind: "update" | "install";
  channel: Channel;
  status: "running" | "done" | "error";
  startedAt: number;
  finishedAt?: number;
  from: string | null;
  to: string | null;
  message: string;
  log: string[];
}

export interface SystemInfo {
  ytdlp: {
    path: string | null;
    version: string | null;
    channel: Channel;
    latest: Record<Channel, string | null>;
    updateAvailable: boolean;
  };
  deno: string | null;
  ffmpeg: string | null;
  canInstall: boolean;
  job: SystemJob | null;
}

export interface Prepared {
  id: string;
  title: string;
  duration: number;
  hasSdVideo: boolean;
}

/**
 * The operating system's media controls (notification, lock screen, headphone buttons) when the browser's
 * Media Session can't reach them: the Android app. Absent elsewhere.
 */
export interface SystemMedia {
  setTrack(track: { title: string; artist: string; album: string; artwork: string }): void;
  setState(state: { playing: boolean; position: number; duration: number }): void;
  onAction(handler: (action: "play" | "pause" | "toggle" | "next" | "previous" | "seek", position?: number) => void): void;
}

/** A song kept on the device for offline listening (FastMusike on Android). */
export interface OfflineEntry {
  track: Track;
  path: string;
  size: number;
  /** Storage it lives on: 0 = internal, 1+ = SD card. */
  volume: number;
  /** When it was saved (ms). */
  at: number;
}

export interface OfflineVolume {
  index: number;
  removable: boolean;
  free: number;
  total: number;
}

/** Offline songs: downloads to the app's own folder on the internal storage or the SD card. */
export interface OfflineBackend {
  /** Loads the saved list, dropping songs whose files are gone (an SD card taken out keeps them, unavailable). */
  load(): Promise<OfflineEntry[]>;
  volumes(): Promise<OfflineVolume[]>;
  download(track: Track, volume: number, onProgress: (fraction: number) => void): Promise<OfflineEntry>;
  cancel(id: string): Promise<void>;
  remove(id: string): Promise<void>;
  /** Moves a song to another storage. */
  move(id: string, volume: number): Promise<OfflineEntry>;
}

/** A backup kept in the hidden app folder of the user's Google Drive. */
export interface DriveBackup {
  id: string;
  name: string;
  modifiedTime: string;
  size: number;
}

/** Backups in Google Drive's app data folder (FastMusike on Android). */
export interface DriveBackend {
  /** Connects the Google account (shows Google's consent screen when `interactive`). */
  connect(interactive: boolean): Promise<void>;
  disconnect(): Promise<void>;
  list(): Promise<DriveBackup[]>;
  upload(name: string, json: string): Promise<DriveBackup>;
  download(id: string): Promise<string>;
  remove(id: string): Promise<void>;
  /** Files of the app folder whose name starts with `prefix` (sync and "continue listening" files), newest first. */
  files(prefix: string): Promise<DriveBackup[]>;
  /** Replaces a file's content. */
  update(id: string, json: string): Promise<DriveBackup>;
}

/** Native side of the sync between phones (FastMusike on Android). */
export interface SyncBridge {
  /** This phone's playlists and favorites as stored. */
  read(): Promise<{ favorites: Track[]; playlists: Playlist[] }>;
  /** Replaces them (the history stays). */
  replace(favorites: Track[], playlists: Playlist[]): Promise<void>;
  /** "Realme RMX3201": how other phones name this one. */
  deviceName(): Promise<string>;
  /** Which app this is, shown next to its name in the device list. */
  platform: "android" | "ios" | "windows";
}

/** Party mode with the screen off (MusikePartyPlugin.java): keeps the whole app awake, not just the music. */
export interface BackgroundBridge {
  /** Awake from now on, until stay(false). */
  stay(on: boolean): Promise<void>;
  /** Whether Android's battery saving already leaves the app alone. */
  unrestricted(): Promise<boolean>;
  /** Android's own question: "let the app always run in the background?". */
  askUnrestricted(): Promise<void>;
  /** The app's page in Android's settings, where phone makers add their own battery switches. */
  openSettings(): Promise<void>;
}

/** A song recognized by listening (Shazam), before it is looked up on YouTube Music. */
export interface IdentifiedSong {
  title: string;
  artist: string;
  album?: string;
  year?: string;
  cover?: string;
  key?: string;
  /** When it was recognized (ms). */
  at: number;
}

export type IdentifyState = "listening" | "trying" | "matched" | "nomatch" | "error" | "permission" | "cancelled";

/** "Identify song" (FastMusike on Android): listens through the microphone and asks Shazam. */
export interface IdentifyBackend {
  start(): Promise<void>;
  cancel(): Promise<void>;
  /** Songs recognized since the last call (including from the Quick Settings card); each comes once. */
  pending(): Promise<IdentifiedSong[]>;
  onState(fn: (state: IdentifyState, match?: IdentifiedSong) => void): void;
  /** "Play" / "Save to playlist" / "open" tapped on the card or a notification. */
  onAction(fn: (a: { action: "play" | "save" | "open"; title: string; artist: string }) => void): void;
}

/** A newer build of the app, published as a GitHub Release (FastMusike's Android app). */
export interface UpdateInfo {
  version: string;
  /** Android versionCode: what decides whether it is newer. */
  code: number;
  notes: string;
  url: string;
  size: number;
}

/** Updates the installed app from GitHub Releases (FastMusike on Android only). */
export interface Updater {
  /**
   * The app can't install its own updates (iPhone: Apple allows that only through stores): "install" opens the
   * release page instead, and the settings explain how to install from the computer.
   */
  manualInstall?: boolean;
  installed(): Promise<{ version: string; code: number }>;
  /** The newest release if it is newer than what is installed, otherwise null. */
  check(): Promise<UpdateInfo | null>;
  /** Downloads the APK; resolves with its path on the phone. */
  download(info: UpdateInfo, onProgress: (fraction: number) => void): Promise<string>;
  /** Hands the APK to Android's installer; `needsPermission` when the user must first allow installs from the app. */
  install(path: string): Promise<{ needsPermission: boolean }>;
  /** Opens the APK's download address in the browser, for when the download fails inside the app. */
  openInBrowser(info: UpdateInfo): Promise<void>;
}

export interface MusikeApi {
  search(q: string, type: "song" | "video", signal?: AbortSignal): Promise<Track[]>;
  suggest(q: string, signal?: AbortSignal): Promise<string[]>;
  radio(id: string): Promise<Track[]>;
  genres(): Promise<Genre[]>;
  genre(id: string, signal?: AbortSignal): Promise<GenrePage>;
  genreArtists(id: string, offset: number): Promise<{ artists: GenreArtist[]; hasMore: boolean }>;
  artist(id: string, signal?: AbortSignal): Promise<ArtistPage>;
  album(id: string, signal?: AbortSignal): Promise<AlbumPage>;
  searchAlbums(q: string, signal?: AbortSignal): Promise<AlbumCard[]>;
  /** Every song of a public or unlisted YouTube / YouTube Music playlist, to import it. */
  ytPlaylist(id: string, signal?: AbortSignal): Promise<{ id: string; title: string; tracks: Track[] }>;
  /** One song by its video id, or null when the video is gone (imports that list only ids, like Google Takeout). */
  trackInfo(id: string, signal?: AbortSignal): Promise<Track | null>;
  /** The music video matching a song, or null when YouTube has none. */
  videoFor(t: Track): Promise<Track | null>;
  prepare(id: string, signal?: AbortSignal): Promise<Prepared>;

  library(): Promise<Library>;
  addFavorite(t: Track): Promise<{ favorites: Track[] }>;
  addFavorites(tracks: Track[]): Promise<{ favorites: Track[] }>;
  removeFavorite(id: string): Promise<{ favorites: Track[] }>;
  pushHistory(t: Track): Promise<{ history: Track[] }>;
  createPlaylist(name: string, tracks?: Track[]): Promise<Playlist>;
  renamePlaylist(id: string, name: string): Promise<Playlist>;
  deletePlaylist(id: string): Promise<void>;
  addToPlaylist(id: string, t: Track | Track[]): Promise<Playlist>;
  removeFromPlaylist(id: string, trackId: string): Promise<Playlist>;
  importLibrary(backup: unknown, mode: "merge" | "replace"): Promise<ImportResult>;

  system(): Promise<SystemInfo>;
  updateYtdlp(channel: Channel): Promise<SystemJob>;
}
