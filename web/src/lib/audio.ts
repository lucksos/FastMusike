import { audioBridge } from "./api";

/**
 * The audio element the player drives.
 *
 * On Android (FastMusike) it is the same NativeAudio, backed by ExoPlayer (MusikeAudioPlugin.java via
 * native/audio.ts): the WebView's own audio shares a process with the interface and stuttered on weak phones.
 *
 * On iOS it is not an `<audio>` at all: the web view's media stack gets cut off by YouTube a few hundred kilobytes
 * into a track (the element pauses, silently, around fifteen seconds), so the app plays natively through the
 * `musikeAudio` handler (ios/App/App/MusikeAudio.swift). This class keeps the slice of the HTMLMediaElement API the
 * player uses — src, play, pause, currentTime, duration, volume, buffered and the events — backed by that player.
 *
 * Everywhere else it is the plain `<audio>` the app has always used.
 */

interface Bridge {
  postMessage(message: unknown): void;
}

/** What the notification and the lock screen show for a song. */
export interface SongMeta {
  id: string;
  title: string;
  artist: string;
  album?: string;
  artwork?: string;
  duration?: number;
}

/** A song queued in the native player (Android). */
export interface QueuedSong extends SongMeta {
  url: string;
}

interface NativePayload {
  id?: string;
  position?: number;
  duration?: number;
  buffered?: number;
  message?: string;
  /** Why a stream failed, short: "403" (YouTube refused it) or the player's error name. */
  reason?: string;
}

const nativeBridge: Bridge | null | undefined =
  (globalThis as { webkit?: { messageHandlers?: { musikeAudio?: Bridge } } }).webkit?.messageHandlers?.musikeAudio ?? audioBridge;

class Buffered {
  constructor(private to: number) {}
  get length() {
    return this.to > 0 ? 1 : 0;
  }
  end(_index: number) {
    return this.to;
  }
}

class NativeAudio extends EventTarget {
  // The player sets these; the native side only needs to know about them.
  private _volume = 1;
  private _muted = false;
  private _src = "";
  private _position = 0;
  private _duration = NaN;
  private _paused = true;
  private _ended = false;
  private _bufferedEnd = 0;
  /** Set while a seek is in flight: the native player keeps reporting the old position until it lands. */
  private _seekTarget: number | null = null;

  /**
   * Android: the songs handed to the native player ahead of time, and the one before the current one (it keeps it
   * for "previous"). Their addresses become `src` when the native player moves to them by itself.
   */
  private _upcoming: QueuedSong[] = [];
  private _previous: QueuedSong | null = null;
  private _current: QueuedSong | null = null;
  /** What the next `src` is (title, artist, cover), for the notification when the native player moves on its own. */
  private _meta: SongMeta | null = null;
  /** Whether this player can queue the next songs itself (`preloadQueue`). */
  readonly canQueueNext: boolean;

  readyState = 0;
  networkState = 0;
  playbackRate = 1;
  error: { code: number; message: string; reason?: string } | null = null;
  preload = "auto";

  constructor(
    private bridge: Bridge,
    canQueueNext = false,
  ) {
    super();
    this.canQueueNext = canQueueNext;
    const host = globalThis as {
      __musikeAudioEvent?: (event: string, data: NativePayload) => void;
      __musikeAudioEl?: NativeAudio;
    };
    host.__musikeAudioEvent = (event, data) => this.fromNative(event, data ?? {});
    // Handy when something needs to poke the player from the console.
    host.__musikeAudioEl = this;
  }

  get src() {
    return this._src;
  }

  set src(value: string) {
    this._src = value;
    // A new song replaces whatever was queued natively.
    this._upcoming = [];
    this._previous = null;
    this._current = this._meta && value ? { ...this._meta, url: value } : null;
    const meta = this._meta;
    this._meta = null;
    this._ended = false;
    this.error = null;
    this.readyState = 0;
    this._bufferedEnd = 0;
    this.bridge.postMessage({ cmd: "load", url: value, id: meta?.id ?? "", meta: meta ?? undefined });
  }

  /** Describes the song the next `src` belongs to (Android: shown natively when the player gets back to it). */
  describe(meta: SongMeta) {
    this._meta = meta;
  }

  get currentTime() {
    return this._position;
  }

  set currentTime(value: number) {
    this._position = value;
    this._seekTarget = value;
    this.bridge.postMessage({ cmd: "seek", to: value });
  }

  get duration() {
    return this._duration;
  }

  get paused() {
    return this._paused;
  }

  get ended() {
    return this._ended;
  }

  get volume() {
    return this._volume;
  }

  set volume(value: number) {
    this._volume = value;
    this.bridge.postMessage({ cmd: "volume", value });
  }

  get muted() {
    return this._muted;
  }

  set muted(value: boolean) {
    this._muted = value;
    this.bridge.postMessage({ cmd: "muted", value });
  }

  get buffered() {
    return new Buffered(this._bufferedEnd);
  }

  getAttribute(name: string) {
    return name === "src" ? this._src : null;
  }

  setAttribute(name: string, value: string) {
    if (name === "src") this.src = value;
  }

  removeAttribute(name: string) {
    if (name !== "src") return;
    this._src = "";
    this._position = 0;
    this.bridge.postMessage({ cmd: "load", url: "" });
  }

  load() {
    if (this._src) this.bridge.postMessage({ cmd: "load", url: this._src });
  }

  /** Queues the songs that follow, in order (or forgets them, with []); the native player moves on by itself. */
  preloadQueue(songs: QueuedSong[]) {
    this._upcoming = songs;
    // "after": the song these follow. If the native player has moved on meanwhile (and its news is still on the
    // way), it ignores this list; the app sends a fresh one once it catches up.
    this.bridge.postMessage({ cmd: "queue", items: songs, after: this._current?.id ?? "" });
  }

  play() {
    this._paused = false;
    this.bridge.postMessage({ cmd: "play" });
    return Promise.resolve();
  }

  pause() {
    this._paused = true;
    this.bridge.postMessage({ cmd: "pause" });
    this.dispatchEvent(new Event("pause"));
  }

  private fromNative(event: string, data: NativePayload) {
    switch (event) {
      case "ready":
        this._duration = data.duration ?? NaN;
        this.readyState = 4;
        this.dispatchEvent(new Event("loadedmetadata"));
        this.dispatchEvent(new Event("durationchange"));
        break;
      case "time": {
        const position = data.position ?? this._position;
        if (data.duration && Number.isFinite(data.duration) && !(Math.abs(data.duration - this._duration) <= 0.5)) {
          this._duration = data.duration;
          this.dispatchEvent(new Event("durationchange"));
        }
        // Right after a seek the player reports no loaded ranges; keep the bar at least up to the playhead.
        const loaded = data.buffered ?? 0;
        if (loaded > 0) this._bufferedEnd = Math.max(loaded, position);
        // Ignore positions from before a pending seek; otherwise the player snaps back to where it was.
        if (this._seekTarget !== null && Math.abs(position - this._seekTarget) > 1.5) {
          this.dispatchEvent(new Event("progress"));
          break;
        }
        this._seekTarget = null;
        this._position = position;
        this._bufferedEnd = Math.max(this._bufferedEnd, position);
        this.dispatchEvent(new Event("timeupdate"));
        this.dispatchEvent(new Event("progress"));
        break;
      }
      case "seeked":
        this._seekTarget = null;
        this._position = data.position ?? this._position;
        this._bufferedEnd = Math.max(this._bufferedEnd, this._position);
        this.dispatchEvent(new Event("seeked"));
        this.dispatchEvent(new Event("timeupdate"));
        this.dispatchEvent(new Event("progress"));
        break;
      case "playing":
        this._paused = false;
        this.readyState = 4;
        this.dispatchEvent(new Event("playing"));
        break;
      case "advanced": {
        // The native player moved on by itself: to a queued song (end of a song, or "next" on the lock screen) or
        // back to the one before (lock screen "previous").
        const at = this._upcoming.findIndex((s) => s.id === data.id);
        if (at >= 0) {
          this._previous = this._current;
          this._current = this._upcoming[at]!;
          this._upcoming = this._upcoming.slice(at + 1);
          this._src = this._current.url;
        } else if (this._previous && this._previous.id === data.id) {
          if (this._current) this._upcoming = [this._current, ...this._upcoming];
          this._current = this._previous;
          this._previous = null;
          this._src = this._current.url;
        }
        this._position = 0;
        this._bufferedEnd = 0;
        this._ended = false;
        this._paused = false;
        this._seekTarget = null;
        this._duration = NaN;
        this.dispatchEvent(new CustomEvent("advanced", { detail: data.id ?? "" }));
        break;
      }
      case "paused":
        // Paused natively: a lock-screen button, a call, another app taking the audio, headphones unplugged (or the
        // app itself, which already knows).
        if (this._paused) break;
        this._paused = true;
        this.dispatchEvent(new Event("pause"));
        break;
      case "ended":
        this._ended = true;
        this._paused = true;
        this.dispatchEvent(new Event("ended"));
        break;
      case "error":
        this.error = { code: 4, message: data.message ?? "Playback failed", reason: data.reason };
        this.dispatchEvent(new Event("error"));
        break;
      default:
        break;
    }
  }
}

/** The audio element for this platform: native on iOS and Android, a real `<audio>` everywhere else. */
export function createAudio(): HTMLAudioElement {
  if (!nativeBridge) {
    const audio = new Audio();
    audio.preload = "auto";
    return audio;
  }
  // Both native players (ExoPlayer on Android, AVPlayer on the iPhone) take the next songs ahead of time.
  return new NativeAudio(nativeBridge, true) as unknown as HTMLAudioElement;
}
