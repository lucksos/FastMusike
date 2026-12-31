import { create } from "zustand";
import { getT, useT } from "../i18n";
import { api, capabilities, explainStreamError, forgetStream, streamSource, systemMedia, type ApiError, type ErrorCode } from "../lib/api";
import { createAudio, type QueuedSong, type SongMeta } from "../lib/audio";
import { shuffled } from "../lib/format";
import type { Track } from "../lib/types";
import { useLibrary } from "../stores/library";
import { openSettings } from "../stores/system";
import { toast } from "../stores/ui";
import { logPlayer } from "../lib/playerLog";
import { withRadio, type PlaySource } from "./source";

export type Repeat = "off" | "all" | "one";
/** A code translated where it is shown (so switching languages updates it), or a server error already in the right language. */
export type StatusNote = "findingClip" | "preparingHd" | "loadingVideo" | "fetchingRadio" | { error: string };
export type Status = "idle" | "loading" | "playing" | "paused" | "error";
type Kind = "audio" | "video";
type Quality = "sd" | "hd";

export interface PlayerState {
  queue: Track[];
  /** Queue order before shuffle was turned on, restored when it is turned off. */
  original: Track[] | null;
  /** Where the queue came from (a playlist, a search...), or null when that isn't known. */
  source: PlaySource | null;
  index: number;
  status: Status;
  /** What playback is busy with (or why it failed), shown instead of the artist. See `useStatusText`. */
  statusText: StatusNote | null;
  /** Which media element is driving playback right now. */
  mediaKind: Kind;
  /** Set when Video mode is on but the current song has no music video on YouTube. */
  videoNote: "noClip" | null;
  /** Intrinsic width/height of the current video, so vertical videos get a vertical stage. */
  videoAspect: number;
  duration: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: Repeat;
  preferVideo: boolean;
  quality: Quality;
  autoRadio: boolean;

  playList: (tracks: Track[], start?: number, source?: PlaySource | null) => void;
  /** Takes over a queue from where another phone stopped (FastMusike's "continue listening"). */
  playFrom: (tracks: Track[], index: number, position: number, source?: PlaySource | null) => void;
  playTrack: (track: Track) => void;
  playNext: (track: Track) => void;
  addToQueue: (track: Track) => void;
  removeAt: (i: number) => void;
  jumpTo: (i: number) => void;
  clearUpcoming: () => void;
  startRadio: (track: Track) => Promise<void>;
  toggle: () => void;
  next: () => void;
  prev: () => void;
  seek: (seconds: number) => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  setPreferVideo: (on: boolean) => void;
  setQuality: (q: Quality) => void;
  setAutoRadio: (on: boolean) => void;
}

// Media elements live outside React so playback survives any re-render or route change.
// On iOS this is the native player behind the same API (see lib/audio.ts).
const audio = createAudio();

export const videoEl = document.createElement("video");
videoEl.playsInline = true;
videoEl.preload = "auto";
videoEl.setAttribute("playsinline", "");
videoEl.className = "block h-full w-full object-contain bg-black";

const mediaFor = (k: Kind): HTMLMediaElement => (k === "video" ? videoEl : audio);

let loaded: { id: string; kind: Kind; quality: Quality } | null = null;
/** The songs handed to the native player ahead (Android), as "id,id,id", or null. See syncNext. */
let queuedNext: string | null = null;

/** The Android native player can hold the next song and start it by itself (lib/audio.ts). */
type QueueingAudio = HTMLMediaElement & {
  canQueueNext?: boolean;
  preloadQueue?: (songs: QueuedSong[]) => void;
  describe?: (meta: SongMeta) => void;
};

/** What the native player shows for a song (notification, lock screen). */
const metaOf = (track: Track): SongMeta => ({
  id: track.id,
  title: track.title,
  artist: track.artist,
  album: track.album,
  artwork: track.art || track.thumb,
  duration: track.duration,
});

/** How many songs the native player gets ahead of time (Android): enough to play on for a while on its own. */
/**
 * Songs handed to the native player ahead of the current one: it goes on through them by itself even while Android
 * keeps the app's JavaScript asleep with the screen off (3 was too few: playback stopped after a while).
 */
const QUEUE_AHEAD = 10;
/**
 * The automatic radio's songs, fetched before the queue ends (native players): `after` is the queue's last song. They
 * go to the native player behind the queue, so the radio starts even while the app's JavaScript is asleep, and join
 * the queue itself (adoptRadio) only when it gets there: until then songs added to the queue still go before them.
 */
let radioAhead: { after: string; tracks: Track[] } | null = null;
let pendingSeek = 0;
/**
 * Set while this device controls another one (stores/control.ts): the store shows the other device's player, and its
 * actions go there. This device's own player waits, paused; `local` is how it was, to put back afterwards.
 */
let mirror: { local: PlayerState; position: number; since: number; onLocalStart: () => void } | null = null;
let token = 0;
let recordedToken = -1;

const STORAGE_KEY = "musike:player";

interface Saved {
  queue: Track[];
  original: Track[] | null;
  source: PlaySource | null;
  index: number;
  position: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: Repeat;
  preferVideo: boolean;
  quality: Quality;
  autoRadio: boolean;
}

function readSaved(): Partial<Saved> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Partial<Saved>;
  } catch {
    return {};
  }
}

const saved = readSaved();

/**
 * Where playback is, kept apart from the player store because it changes several times a second: only the few
 * components that draw the time or a progress bar subscribe to it, instead of every track row on the page
 * re-checking its selectors on each tick.
 */
interface Progress {
  position: number;
  buffered: number;
}
export const useProgress = create<Progress>(() => ({ position: saved.position ?? 0, buffered: 0 }));
const progress = () => useProgress.getState();
const setProgress = (p: Partial<Progress>) => useProgress.setState(p);

/**
 * Songs from YouTube Music are "art tracks": audio with a still cover. In Video mode we play the
 * song's music video instead. Song id → video id, or null when YouTube has no clip for it.
 */
const clipFor = new Map<string, string | null>();
const clipLookups = new Map<string, Promise<string | null>>();

function lookupClip(track: Track): Promise<string | null> {
  if (track.kind === "video") return Promise.resolve(track.id);
  if (clipFor.has(track.id)) return Promise.resolve(clipFor.get(track.id)!);
  let lookup = clipLookups.get(track.id);
  if (!lookup) {
    lookup = api
      .videoFor(track)
      .then(
        (v) => {
          const id = v?.id ?? null;
          clipFor.set(track.id, id);
          return id;
        },
        () => null, // network hiccup: don't remember it, try again next time
      )
      .finally(() => clipLookups.delete(track.id));
    clipLookups.set(track.id, lookup);
  }
  return lookup;
}

const needsClipLookup = (track: Track, preferVideo: boolean) =>
  preferVideo && track.kind === "song" && !clipFor.has(track.id);

export const usePlayer = create<PlayerState>((set, get) => {
  const kindFor = (track: Track): Kind =>
    capabilities.video && get().preferVideo && (track.kind === "video" || !!clipFor.get(track.id)) ? "video" : "audio";
  /** The YouTube id to stream: the song itself, or its music video in Video mode. */
  const mediaIdFor = (track: Track, kind: Kind) =>
    kind === "video" && track.kind !== "video" ? clipFor.get(track.id)! : track.id;
  const noteFor = (track: Track) =>
    get().preferVideo && track.kind === "song" && clipFor.get(track.id) === null ? ("noClip" as const) : null;
  const activeMedia = (): HTMLMediaElement | null => (loaded ? mediaFor(loaded.kind) : null);

  function play(media: HTMLMediaElement) {
    media.play().catch((err: DOMException) => {
      if (err.name === "AbortError") return; // src changed mid-start
      if (err.name === "NotAllowedError") set({ status: "paused" }); // autoplay blocked
    });
  }

  function load(index: number, opts: { autoplay?: boolean; startAt?: number } = {}) {
    const s = get();
    const track = s.queue[index];
    if (!track) return;
    logPlayer(`tocar ${track.id} "${track.title}" (${index + 1} de ${s.queue.length})`);

    // Video mode on a song: find its music video first, then load whichever fits.
    if (needsClipLookup(track, s.preferVideo)) {
      const mine = ++token;
      set({
        index,
        status: "loading",
        statusText: "findingClip",
        videoNote: null,
        duration: track.duration,
      });
      setProgress({ position: opts.startAt ?? 0, buffered: 0 });
      activeMedia()?.pause();
      setMetadata(track);
      void lookupClip(track).then(() => mine === token && load(index, opts));
      return;
    }

    const kind = kindFor(track);
    const media = mediaFor(kind);
    const other = mediaFor(kind === "video" ? "audio" : "video");
    other.pause();
    if (other.getAttribute("src")) {
      other.removeAttribute("src");
      other.load();
    }

    token++;
    loaded = { id: track.id, kind, quality: s.quality };
    queuedNext = null; // loading a song replaces the native player's whole list
    pendingSeek = opts.startAt ?? 0;
    const autoplay = opts.autoplay !== false;
    set({
      index,
      mediaKind: kind,
      status: autoplay ? "loading" : "paused",
      // Video may need a server-side download first (HD, or videos without a combined SD stream).
      statusText: kind === "video" ? (s.quality === "hd" ? "preparingHd" : "loadingVideo") : null,
      videoNote: noteFor(track),
      duration: track.duration,
    });
    setProgress({ position: pendingSeek, buffered: 0 });
    media.volume = s.volume;
    media.muted = s.muted;
    const start = (src: string) => {
      (media as QueueingAudio).describe?.(metaOf(track));
      media.src = src;
      if (autoplay) play(media);
    };
    // The server's proxy URL is known right away; on Android the stream is first resolved on the phone.
    const source = streamSource(mediaIdFor(track, kind), kind, s.quality);
    if (typeof source === "string") start(source);
    else {
      const mine = token;
      source.then(
        (src) => mine === token && start(src),
        (err: ApiError) => mine === token && report(err.message, err.code),
      );
    }
    setMetadata(track);
  }

  async function continueWithRadio() {
    const s = get();
    const last = s.queue[s.index];
    if (!last) return;
    // Already fetched while the queue was ending: go straight on.
    if (adoptRadio()) return load(get().index + 1);
    set({ status: "loading", statusText: "fetchingRadio" });
    logPlayer("fim da fila: buscando rádio");
    try {
      const tracks = await api.radio(last.id);
      if (mirror) return;
      radioAhead = { after: last.id, tracks };
      if (!adoptRadio()) throw new Error("empty");
      load(get().index + 1);
    } catch (e) {
      logPlayer(`rádio falhou: ${(e as Error).message} — parou`);
      if (mirror) return;
      set({ status: "paused", statusText: null });
      setProgress({ position: 0 });
    }
  }

  /** Puts the radio's songs at the end of the queue. False when there are none for the queue as it is now. */
  function adoptRadio(): boolean {
    const s = get();
    const last = s.queue[s.queue.length - 1];
    const more = radioSongs(s);
    if (!last || !more.length) return false;
    radioAhead = null;
    set({
      queue: [...s.queue, ...more],
      original: s.original ? [...s.original, ...more] : null,
      source: withRadio(s.source, last.title, more.map((t) => t.id)),
    });
    toast(getT().player.radioContinuing(last.title));
    logPlayer(`rádio: +${more.length} músicas`);
    return true;
  }

  function onStarted() {
    void syncNext();
    const s = get();
    const track = s.queue[s.index];
    if (!track || recordedToken === token) return;
    recordedToken = token;
    useLibrary.getState().recordPlay(track);
    // Warm up the next track (and, in Video mode, find and resolve its clip) so it starts quickly.
    const upcoming = s.queue[s.index + 1];
    if (!upcoming) return;
    if (s.preferVideo) void lookupClip(upcoming).then((id) => api.prepare(id ?? upcoming.id).catch(() => {}));
    else api.prepare(upcoming.id).catch(() => {});
  }

  function onEnded() {
    const s = get();
    if (s.repeat === "one") {
      const media = activeMedia();
      if (media) {
        media.currentTime = 0;
        play(media);
      }
      return;
    }
    if (s.index < s.queue.length - 1) return load(s.index + 1);
    if (s.repeat === "all" && s.queue.length) return load(0);
    if (s.autoRadio) return void continueWithRadio();
    logPlayer("fim da fila (rádio automático desligado) — parou");
    set({ status: "paused" });
    setProgress({ position: 0 });
  }

  /** Songs that failed one after another, without one playing in between. */
  let failedInRow = 0;
  /** After this many in a row, the problem is rarely the songs (the connection, YouTube): stop skipping. */
  const MAX_FAILED_IN_ROW = 3;

  /** Shows why a track can't play, then moves on (unless every track would fail the same way). */
  function report(message: string, code?: ErrorCode) {
    const mine = token;
    set({ status: "error", statusText: { error: message } });
    const track = get().queue[get().index];
    failedInRow++;
    logPlayer(`erro em ${track?.id}: ${message} (${failedInRow} seguidos)`);
    // Offline, or several in a row: skipping on would only mark the whole queue as unplayable. Stop and say so;
    // play tries this song again.
    if (!navigator.onLine || failedInRow >= MAX_FAILED_IN_ROW) {
      failedInRow = 0;
      logPlayer(navigator.onLine ? "várias falhas seguidas — parou" : "sem internet — parou");
      toast(navigator.onLine ? getT().player.manyFailed : getT().player.offline, "error");
      return;
    }
    // Tool problems hit every track: offer the fix instead of skipping through the whole queue.
    const toolProblem = code === "tool_missing" || code === "maybe_outdated";
    const t = getT();
    toast(
      t.player.cantPlay(track?.title ?? t.player.aTrack, message),
      "error",
      toolProblem ? { label: code === "tool_missing" ? t.common.install : t.common.update, run: openSettings } : undefined,
    );
    if (code !== "tool_missing" && get().index < get().queue.length - 1) {
      setTimeout(() => mine === token && get().next(), 2500);
    }
  }

  // A stream that won't play gets fresh tries from the same spot before giving up: a new link from a new session,
  // then (if that's refused too) from another client. Failing later in the song is usually just an expired link.
  const RETRIES = 2;
  let retrySong = "";
  let retries = 0;
  let retrying = -1;

  function onError(media: HTMLMediaElement) {
    const mine = token;
    if (retrying === mine) return; // the media reports some errors twice
    const url = media.currentSrc || media.src;
    const song = get().queue[get().index]?.id ?? "";
    if (song !== retrySong) {
      retrySong = song;
      retries = 0;
    }
    if (capabilities.retryOnError && retries < RETRIES) {
      const at = media.currentTime || progress().position;
      retries++;
      retrying = mine;
      logPlayer(`link recusado (${(media.error as { reason?: string } | null)?.reason ?? "?"}): nova tentativa ${retries} de ${RETRIES}`);
      void forgetStream(url, at < 1).then(() => {
        if (mine !== token) return;
        load(get().index, { startAt: at, autoplay: true });
      });
      return;
    }
    set({ status: "error" });
    explainStreamError(url, (media.error as { reason?: string } | null)?.reason).then(({ message, code }) => {
      if (mine === token) report(message, code);
    });
  }

  function wire(media: HTMLMediaElement) {
    const isActive = () => !mirror && activeMedia() === media;
    /**
     * The music started here while controlling another device (the lock screen's or a headphone's play button, which
     * the phone's own player answers): this device's player comes back. Right after taking control, it's only the
     * echo of something from before.
     */
    const startedHere = () => {
      if (mirror && activeMedia() === media && !media.paused && Date.now() - mirror.since > 1500) mirror.onLocalStart();
    };
    media.addEventListener("loadedmetadata", () => {
      if (!isActive()) return;
      if (pendingSeek > 0) {
        media.currentTime = pendingSeek;
        pendingSeek = 0;
      }
      if (Number.isFinite(media.duration)) set({ duration: media.duration });
      if (media === videoEl && videoEl.videoWidth && videoEl.videoHeight) {
        set({ videoAspect: videoEl.videoWidth / videoEl.videoHeight });
      }
      syncPositionState();
    });
    media.addEventListener("durationchange", () => {
      if (isActive() && Number.isFinite(media.duration)) set({ duration: media.duration });
    });
    media.addEventListener("playing", () => {
      startedHere();
      if (!isActive()) return;
      failedInRow = 0;
      set({ status: "playing", statusText: null });
      onStarted();
      syncPlaybackState();
    });
    media.addEventListener("pause", () => {
      if (!isActive() || media.ended || get().status === "loading" || get().status === "error") return;
      set({ status: "paused" });
      syncPlaybackState();
    });
    media.addEventListener("waiting", () => {
      if (isActive() && !media.paused) set({ status: "loading" });
    });
    media.addEventListener("timeupdate", () => {
      if (!isActive() || pendingSeek > 0) return;
      // With the screen off or the app in the background nothing is drawn: skip the re-renders and save the
      // CPU for the audio. The position is caught up when the app comes back (see the visibilitychange below).
      if (!document.hidden && Math.abs(media.currentTime - progress().position) >= 0.25) {
        setProgress({ position: media.currentTime });
      }
      syncSystemMedia(); // throttled on the other side
    });
    media.addEventListener("progress", () => {
      if (!isActive() || !media.buffered.length || document.hidden) return;
      const end = media.buffered.end(media.buffered.length - 1);
      if (Math.abs(end - progress().buffered) >= 1) setProgress({ buffered: end });
    });
    media.addEventListener("seeked", () => isActive() && syncPositionState());
    // Android: the native player moved on without waiting for us: at the end of a song, or by a lock-screen
    // button ("next" to a queued song, "previous" back to the one before). With the screen off these may arrive
    // several at once when the app wakes up; each one moves one step.
    media.addEventListener("advanced", (e) => {
      startedHere();
      if (!isActive()) return;
      const id = (e as CustomEvent<string>).detail;
      logPlayer(`o player passou sozinho para ${id}`);
      queuedNext = null;
      // Past the end of the queue, into the radio's songs: they join the queue now.
      const before = get();
      if (
        radioFollows(before) &&
        !upcomingIndices(before, QUEUE_AHEAD).some((k) => before.queue[k]?.id === id) &&
        radioSongs(before).some((t) => t.id === id)
      ) {
        adoptRadio();
      }
      const s = get();
      const ahead = upcomingIndices(s, QUEUE_AHEAD);
      const back = s.index > 0 && s.queue[s.index - 1]?.id === id ? s.index - 1 : -1;
      const i = ahead.find((k) => s.queue[k]?.id === id) ?? (back >= 0 ? back : ahead[0] ?? -1);
      const track = i >= 0 ? s.queue[i] : undefined;
      if (!track || track.id !== id) {
        // The queue changed after that song was handed over: play what comes next now.
        if (track) load(i);
        else {
          media.pause();
          set({ status: "paused" });
          setProgress({ position: 0 });
        }
        return;
      }
      token++;
      loaded = { id: track.id, kind: "audio", quality: s.quality };
      pendingSeek = 0;
      set({ index: i, status: "playing", statusText: null, videoNote: null, duration: track.duration });
      setProgress({ position: 0, buffered: 0 });
      setMetadata(track);
      onStarted();
      syncPlaybackState();
    });
    media.addEventListener("ended", () => isActive() && onEnded());
    media.addEventListener("error", () => isActive() && media.getAttribute("src") && onError(media));
  }
  wire(audio);
  wire(videoEl);

  const reloadIfKindChanged = () => {
    const s = get();
    const track = s.queue[s.index];
    if (!track) return;
    set({ videoNote: noteFor(track) });
    if (!loaded || loaded.id !== track.id) return;
    const wasPlaying = s.status === "playing" || s.status === "loading";
    const startAt = currentPosition();
    if (needsClipLookup(track, s.preferVideo)) return load(s.index, { startAt, autoplay: wasPlaying });
    const kind = kindFor(track);
    if (loaded.kind === kind && (kind === "audio" || loaded.quality === s.quality)) return;
    load(s.index, { startAt, autoplay: wasPlaying });
  };

  return {
    queue: saved.queue ?? [],
    original: saved.original ?? null,
    source: saved.source ?? null,
    index: saved.index ?? 0,
    status: saved.queue?.length ? "paused" : "idle",
    statusText: null,
    mediaKind: "audio",
    videoNote: null,
    videoAspect: 16 / 9,
    duration: saved.queue?.[saved.index ?? 0]?.duration ?? 0,
    volume: saved.volume ?? 0.9,
    muted: saved.muted ?? false,
    shuffle: saved.shuffle ?? false,
    repeat: saved.repeat ?? "off",
    // Builds without video (Android) always play audio, whatever a backup or an old session says.
    preferVideo: capabilities.video && (saved.preferVideo ?? false),
    quality: saved.quality ?? "sd",
    autoRadio: saved.autoRadio ?? true,

    playList: (tracks, start = 0, source = null) => {
      if (!tracks.length) return;
      const first = tracks[start] ?? tracks[0];
      if (get().shuffle) {
        const rest = tracks.filter((_, i) => i !== start);
        set({ queue: [first, ...shuffled(rest)], original: tracks.slice(), source });
        load(0);
      } else {
        set({ queue: tracks.slice(), original: null, source });
        load(start);
      }
    },

    playFrom: (tracks, index, position, source = null) => {
      if (!tracks.length) return;
      const at = Math.min(Math.max(0, index), tracks.length - 1);
      set({ queue: tracks.slice(), original: null, shuffle: false, source });
      load(at, { startAt: Math.max(0, position), autoplay: true });
    },

    playTrack: (track) => {
      const s = get();
      const at = s.queue.findIndex((t) => t.id === track.id);
      if (at >= 0) return load(at);
      if (!s.queue.length) return get().playList([track]);
      const insert = s.index + 1;
      set({
        queue: [...s.queue.slice(0, insert), track, ...s.queue.slice(insert)],
        original: s.original ? [...s.original, track] : null,
      });
      load(insert);
    },

    playNext: (track) => {
      const s = get();
      if (!s.queue.length) return get().playList([track]);
      const insert = s.index + 1;
      set({
        queue: [...s.queue.slice(0, insert), track, ...s.queue.slice(insert)],
        original: s.original ? [...s.original, track] : null,
      });
      toast(getT().player.playsNext(track.title));
    },

    addToQueue: (track) => {
      const s = get();
      if (!s.queue.length) return get().playList([track]);
      set({ queue: [...s.queue, track], original: s.original ? [...s.original, track] : null });
      toast(getT().player.addedToQueue(track.title));
    },

    removeAt: (i) => {
      const s = get();
      if (i < 0 || i >= s.queue.length) return;
      const removed = s.queue[i];
      const queue = s.queue.filter((_, j) => j !== i);
      const original = s.original?.filter((t) => t !== removed) ?? null;
      if (i < s.index) return set({ queue, original, index: s.index - 1 });
      if (i > s.index) return set({ queue, original });
      // Removing the current track: move on to whatever takes its place.
      set({ queue, original });
      if (queue[i]) load(i, { autoplay: s.status === "playing" });
      else {
        activeMedia()?.pause();
        loaded = null;
        set({ index: Math.max(0, queue.length - 1), status: queue.length ? "paused" : "idle" });
        setProgress({ position: 0 });
      }
    },

    jumpTo: (i) => load(i),

    clearUpcoming: () => {
      const s = get();
      const keep = s.queue.slice(0, s.index + 1);
      set({ queue: keep, original: s.original ? keep.slice() : null });
    },

    startRadio: async (track) => {
      toast(getT().player.startingRadio(track.title));
      try {
        const related = await api.radio(track.id);
        get().playList([track, ...related.filter((t) => t.id !== track.id)], 0, { kind: "radio", title: track.title });
      } catch (e) {
        toast((e as Error).message, "error");
      }
    },

    toggle: () => {
      const s = get();
      const track = s.queue[s.index];
      if (!track) return;
      const kind = kindFor(track);
      const stale =
        !loaded ||
        loaded.id !== track.id ||
        loaded.kind !== kind ||
        (kind === "video" && loaded.quality !== s.quality) ||
        needsClipLookup(track, s.preferVideo);
      if (stale || s.status === "error") return load(s.index, { startAt: currentPosition() });
      const media = mediaFor(kind);
      if (media.paused) play(media);
      else media.pause();
    },

    next: () => {
      const s = get();
      if (s.index < s.queue.length - 1) return load(s.index + 1);
      if (s.repeat === "all" && s.queue.length) return load(0);
      if (s.autoRadio) void continueWithRadio();
    },

    prev: () => {
      const s = get();
      if (currentPosition() > 3 || s.index === 0) return get().seek(0);
      load(s.index - 1);
    },

    seek: (seconds) => {
      const t = Math.max(0, Math.min(seconds, get().duration || seconds));
      setProgress({ position: t });
      const media = activeMedia();
      const track = get().queue[get().index];
      if (!media || !track || loaded?.id !== track.id || media.readyState === 0) {
        pendingSeek = t;
        return;
      }
      media.currentTime = t;
    },

    setVolume: (v) => {
      const volume = Math.max(0, Math.min(1, v));
      audio.volume = videoEl.volume = volume;
      const muted = volume === 0 ? true : false;
      audio.muted = videoEl.muted = muted;
      set({ volume, muted });
    },

    toggleMute: () => {
      const muted = !get().muted;
      audio.muted = videoEl.muted = muted;
      if (!muted && get().volume === 0) get().setVolume(0.6);
      else set({ muted });
    },

    toggleShuffle: () => {
      const s = get();
      const current = s.queue[s.index];
      if (!s.shuffle) {
        const rest = s.queue.filter((_, i) => i !== s.index);
        set({ shuffle: true, original: s.queue, queue: current ? [current, ...shuffled(rest)] : shuffled(rest), index: 0 });
        return;
      }
      const present = new Set(s.queue);
      const base = (s.original ?? s.queue).filter((t) => present.has(t));
      const extra = s.queue.filter((t) => !base.includes(t));
      const queue = [...base, ...extra];
      set({ shuffle: false, original: null, queue, index: Math.max(0, current ? queue.indexOf(current) : 0) });
    },

    cycleRepeat: () => {
      const order: Repeat[] = ["off", "all", "one"];
      set({ repeat: order[(order.indexOf(get().repeat) + 1) % order.length] });
    },

    setPreferVideo: (on) => {
      if (on && !capabilities.video) return;
      set({ preferVideo: on });
      reloadIfKindChanged();
    },

    setQuality: (quality) => {
      set({ quality });
      reloadIfKindChanged();
    },

    setAutoRadio: (autoRadio) => set({ autoRadio }),
  };
});

audio.volume = videoEl.volume = usePlayer.getState().volume;
audio.muted = videoEl.muted = usePlayer.getState().muted;

export const selectCurrent = (s: PlayerState): Track | null => s.queue[s.index] ?? null;

/** The queue position that plays after the current one, or -1 at the end (radio, if on, is decided then). */
function nextIndex(s: PlayerState): number {
  if (s.repeat === "one") return s.index;
  if (s.index < s.queue.length - 1) return s.index + 1;
  if (s.repeat === "all" && s.queue.length) return 0;
  return -1;
}

/** The queue positions that play after the current one, in order (at most `count`; repeat-one is the same song). */
function upcomingIndices(s: PlayerState, count: number): number[] {
  const out: number[] = [];
  let at = s;
  for (let k = 0; k < count; k++) {
    const i = nextIndex(at);
    if (i < 0) break;
    out.push(i);
    if (s.repeat === "one" || i === s.index) break; // the same song again: nothing further to queue
    at = { ...at, index: i };
  }
  return out;
}

/** Whether the automatic radio is what plays when the queue ends. */
const radioFollows = (s: PlayerState) => s.autoRadio && s.repeat === "off";

/** The radio's songs already fetched for this queue, without those it has; empty when they were for another ending. */
function radioSongs(s: PlayerState): Track[] {
  if (!radioAhead || radioAhead.after !== s.queue[s.queue.length - 1]?.id) return [];
  const seen = new Set(s.queue.map((t) => t.id));
  const fresh = radioAhead.tracks.filter((t) => !seen.has(t.id) && !!seen.add(t.id));
  return fresh.slice(0, 25);
}

const RADIO_TRIES = 3;
const RADIO_RETRY_MS = 20_000;
let radioFetch = { after: "", tries: 0, busy: false, at: 0 };

/** Fetches the radio before the queue ends, while the app is still awake, and hands it over behind the queue. */
async function fetchRadioAhead() {
  const after = usePlayer.getState().queue.at(-1)?.id;
  if (!after || !navigator.onLine) return;
  if (radioFetch.after !== after) radioFetch = { after, tries: 0, busy: false, at: 0 };
  const mine = radioFetch;
  if (mine.busy || mine.tries >= RADIO_TRIES || Date.now() - mine.at < RADIO_RETRY_MS) return;
  mine.busy = true;
  mine.tries++;
  try {
    const tracks = await api.radio(after);
    if (mine !== radioFetch) return; // the queue ends in another song now
    radioAhead = { after, tracks };
    const found = radioSongs(usePlayer.getState()).length;
    if (!found) throw new Error("empty");
    logPlayer(`rádio pronta para o fim da fila: ${found} músicas`);
    void syncNext();
  } catch (e) {
    if (mine !== radioFetch) return;
    radioAhead = null;
    logPlayer(`rádio antecipada falhou (${mine.tries} de ${RADIO_TRIES}): ${(e as Error).message}`);
    if (mine.tries < RADIO_TRIES) setTimeout(() => mine === radioFetch && void syncNext(), RADIO_RETRY_MS + 100);
  } finally {
    mine.busy = false;
    mine.at = Date.now();
  }
}

/**
 * Hands the next few songs to the native player ahead of time (Android), with what the notification shows for them,
 * so they start right when the previous one ends (gaplessly) and the lock screen's buttons can move between them,
 * even while Android keeps the app's JavaScript asleep with the screen off. When the queue ends within those songs,
 * the automatic radio's follow it. Called when a song starts and whenever the queue, the position in it, the repeat
 * mode or the automatic radio changes.
 */
async function syncNext() {
  const media = audio as QueueingAudio;
  if (mirror || !media.canQueueNext || !media.preloadQueue || !loaded || loaded.kind !== "audio") return;
  const s = usePlayer.getState();
  // Only once the current song is in the player: songs queued before its "load" would be wiped by it.
  if (s.status !== "playing" && s.status !== "paused") return;
  const tracks = upcomingIndices(s, QUEUE_AHEAD).map((i) => s.queue[i]!);
  const room = radioFollows(s) ? QUEUE_AHEAD - tracks.length : 0;
  const radio = room > 0 ? radioSongs(s) : [];
  const keyOf = (radioIds: string[]) => [...tracks.map((t) => t.id), ...radioIds].join(",");
  const want = keyOf(radio.slice(0, room).map((t) => t.id));
  const needsRadio = room > 0 && !radio.length;
  if (want === queuedNext) {
    if (needsRadio) void fetchRadioAhead();
    return;
  }
  queuedNext = want;
  const mine = token;
  const stale = () => mine !== token || queuedNext !== want;
  const songs: QueuedSong[] = [];
  const resolve = async (track: Track): Promise<boolean> => {
    try {
      const source = streamSource(track.id, "audio", s.quality);
      const url = typeof source === "string" ? source : await source;
      songs.push({ ...metaOf(track), url });
      return true;
    } catch {
      return false;
    }
  };
  for (const track of tracks) {
    const ok = await resolve(track);
    if (stale()) return;
    if (!ok) break; // this one can't be resolved now: the app handles it when it gets there
  }
  const complete = songs.length === tracks.length;
  // The radio only follows a complete queue. A song of it that can't play is left out: another takes its place.
  const refused = new Set<string>();
  if (complete) {
    for (const track of radio) {
      if (songs.length >= QUEUE_AHEAD || refused.size >= 5) break;
      const ok = await resolve(track);
      if (stale()) return;
      if (!ok) refused.add(track.id);
    }
  }
  if (refused.size && radioAhead && navigator.onLine) {
    radioAhead = { ...radioAhead, tracks: radioAhead.tracks.filter((t) => !refused.has(t.id)) };
  }
  media.preloadQueue(songs);
  const fromRadio = Math.max(0, songs.length - tracks.length);
  logPlayer(
    `fila do player: ${songs.length - fromRadio} de ${tracks.length} próximas prontas` +
      (fromRadio ? ` + ${fromRadio} da rádio` : ""),
  );
  // Try the rest again on the next change; else remember what the player really has.
  queuedNext = complete ? keyOf(songs.slice(tracks.length).map((t) => t.id)) : null;
  if (complete && needsRadio) void fetchRadioAhead();
}

usePlayer.subscribe((s, prev) => {
  if (s.queue !== prev.queue || s.index !== prev.index || s.repeat !== prev.repeat || s.autoRadio !== prev.autoRadio || s.status !== prev.status) {
    void syncNext();
  }
});

/**
 * Puts a song a guest asked for (party mode) in this player's queue at `at`, or starts with it when nothing is there.
 * Controlling another device, it goes to the end of that one's queue, which only it can rearrange.
 */
export function insertTrack(track: Track, at: number) {
  const s = usePlayer.getState();
  if (!s.queue.length) return s.playList([track]);
  if (mirror) return s.addToQueue(track);
  const i = Math.max(s.index + 1, Math.min(at, s.queue.length));
  usePlayer.setState({
    queue: [...s.queue.slice(0, i), track, ...s.queue.slice(i)],
    original: s.original ? [...s.original, track] : null,
  });
}

/** The element playing right now, if a track is loaded. */
function activeMediaElement(): HTMLMediaElement | null {
  return loaded ? mediaFor(loaded.kind) : null;
}

/** The live position: the media element's own clock (the store may lag while the app is in the background). */
function currentPosition(): number {
  if (mirror) return progress().position;
  const media = activeMediaElement();
  const current = selectCurrent(usePlayer.getState());
  if (media && loaded?.id === current?.id && pendingSeek === 0 && media.readyState > 0) return media.currentTime;
  return progress().position;
}

/** The current position, for code outside React (keyboard shortcuts). */
export const getPosition = () => currentPosition();

const ACTIONS = [
  "playList", "playFrom", "playTrack", "playNext", "addToQueue", "removeAt", "jumpTo", "clearUpcoming", "startRadio",
  "toggle", "next", "prev", "seek", "setVolume", "toggleMute", "toggleShuffle", "cycleRepeat", "setPreferVideo",
  "setQuality", "setAutoRadio",
] as const;
export type PlayerActions = Pick<PlayerState, (typeof ACTIONS)[number]>;

let leaving = false;
export const isMirroring = () => mirror !== null || leaving;
/** This device's own player, also while the store shows another device's. */
export const localPlayer = (): PlayerState => mirror?.local ?? usePlayer.getState();

/** Stops the music here, including a song still loading. */
export function pauseHere() {
  const position = currentPosition();
  token++; // whatever was still loading here doesn't start any more
  const playing = usePlayer.getState().status;
  if (playing === "playing" || playing === "loading") usePlayer.setState({ status: "paused", statusText: null });
  activeMediaElement()?.pause();
  syncPlaybackState();
  setProgress({ position });
}

/** The store becomes another device's player: `actions` go there, updateMirror() brings its state. */
export function enterMirror(actions: PlayerActions, onLocalStart: () => void) {
  if (mirror) leaveMirror();
  pauseHere();
  const { position } = progress();
  persist();
  mirror = { local: usePlayer.getState(), position, since: Date.now(), onLocalStart };
  usePlayer.setState({ ...actions, original: null, mediaKind: "audio", preferVideo: false, videoNote: null, statusText: null });
}

export function updateMirror(state: Partial<PlayerState>, position?: number) {
  if (!mirror) return;
  usePlayer.setState(state);
  if (position !== undefined) setProgress({ position, buffered: 0 });
}

/** Back to this device's own player, as it was (paused). */
export function leaveMirror() {
  if (!mirror) return;
  const { local, position } = mirror;
  mirror = null;
  // Not news to anyone following the player: this device's music is where it was.
  leaving = true;
  usePlayer.setState(local, true);
  leaving = false;
  setProgress({ position, buffered: 0 });
}

/** Whether the track can be shown as video (art tracks are audio with a still image). */

// Persistence: resume the same queue and position after a reload.

// The queue can hold hundreds of tracks: it is only serialized again when it actually changed, and the save is
// skipped altogether while nothing moved (a paused player used to rewrite the same text every 4 seconds).
let queueJson = "";
let queueRef: Track[] | null = null;
let originalRef: Track[] | null = null;
let lastSaved = "";

function persist() {
  if (mirror) return; // what's in the store is another device's
  const s = usePlayer.getState();
  if (s.queue !== queueRef || s.original !== originalRef) {
    queueRef = s.queue;
    originalRef = s.original;
    queueJson = JSON.stringify({ queue: s.queue.slice(0, 500), original: s.original?.slice(0, 500) ?? null });
  }
  const rest: Omit<Saved, "queue" | "original"> = {
    source: s.source,
    index: s.index,
    position: Math.floor(currentPosition()),
    volume: s.volume,
    muted: s.muted,
    shuffle: s.shuffle,
    repeat: s.repeat,
    preferVideo: s.preferVideo,
    quality: s.quality,
    autoRadio: s.autoRadio,
  };
  // Same shape as before ({queue, original, ...rest}), so older saves keep loading.
  const json = `${queueJson.slice(0, -1)},${JSON.stringify(rest).slice(1)}`;
  if (json === lastSaved) return;
  try {
    localStorage.setItem(STORAGE_KEY, json);
    lastSaved = json;
  } catch {
    /* storage full or blocked */
  }
}
setInterval(persist, 4000);
addEventListener("pagehide", persist);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") return persist();
  // Back on screen: catch up with what played while the progress updates were paused.
  const media = activeMediaElement();
  if (mirror || !media || loaded?.id !== selectCurrent(usePlayer.getState())?.id || pendingSeek > 0 || media.readyState === 0) return;
  setProgress({
    position: media.currentTime,
    buffered: media.buffered.length ? media.buffered.end(media.buffered.length - 1) : progress().buffered,
  });
});

// Media Session: lock-screen, headset and notification controls.

function setMetadata(track: Track) {
  systemMedia?.setTrack({ title: track.title, artist: track.artist, album: track.album ?? "", artwork: track.art || track.thumb });
  if (!("mediaSession" in navigator)) return;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: track.title,
    artist: track.artist,
    album: track.album ?? "",
    artwork:
      track.kind === "video"
        ? [
            { src: track.art, sizes: "1280x720", type: "image/jpeg" },
            { src: track.thumb, sizes: "320x180", type: "image/jpeg" },
          ]
        : [{ src: track.art, sizes: "544x544", type: "image/jpeg" }],
  });
}

/** The phone's notification and lock screen. A track that is loading is about to play, so it counts as playing:
 *  reporting a pause between tracks would let Android stop the app in the background. */
function syncSystemMedia() {
  if (!systemMedia || mirror) return;
  const { status, duration } = usePlayer.getState();
  const position = currentPosition();
  systemMedia.setState({ playing: status === "playing" || status === "loading", position, duration });
}

function syncPlaybackState() {
  syncSystemMedia();
  if (!("mediaSession" in navigator)) return;
  navigator.mediaSession.playbackState = usePlayer.getState().status === "playing" ? "playing" : "paused";
  syncPositionState();
}

function syncPositionState() {
  syncSystemMedia();
  const { duration } = usePlayer.getState();
  const position = currentPosition();
  if (!("mediaSession" in navigator) || !navigator.mediaSession.setPositionState) return;
  if (!Number.isFinite(duration) || duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState({ duration, position: Math.min(position, duration), playbackRate: 1 });
  } catch {
    /* some browsers reject transient states */
  }
}

if (systemMedia) {
  const p = () => usePlayer.getState();
  systemMedia.onAction((action, position) => {
    if (action === "play" && p().status !== "playing") p().toggle();
    else if (action === "pause" && p().status === "playing") p().toggle();
    else if (action === "toggle") p().toggle();
    else if (action === "next") p().next();
    else if (action === "previous") p().prev();
    else if (action === "seek" && position != null) p().seek(position);
  });
}

if ("mediaSession" in navigator) {
  const ms = navigator.mediaSession;
  const p = () => usePlayer.getState();
  const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
    ["play", () => p().status !== "playing" && p().toggle()],
    ["pause", () => p().status === "playing" && p().toggle()],
    ["previoustrack", () => p().prev()],
    ["nexttrack", () => p().next()],
    ["seekto", (d) => d.seekTime != null && p().seek(d.seekTime)],
    ["seekbackward", (d) => p().seek(currentPosition() - (d.seekOffset ?? 10))],
    ["seekforward", (d) => p().seek(currentPosition() + (d.seekOffset ?? 10))],
  ];
  for (const [action, handler] of handlers) {
    try {
      ms.setActionHandler(action, handler);
    } catch {
      /* action not supported */
    }
  }
  const restored = selectCurrent(usePlayer.getState());
  if (restored) setMetadata(restored);
}

/** The player's status line in the current language, or null when there is nothing to say. */
export function useStatusText(): string | null {
  const note = usePlayer((s) => s.statusText);
  const t = useT();
  if (note === null) return null;
  return typeof note === "string" ? t.player.status[note] : note.error;
}
