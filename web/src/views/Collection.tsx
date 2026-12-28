import {
  ArrowCircleDownIcon,
  DotsThreeIcon,
  MagnifyingGlassIcon,
  PauseIcon,
  PencilSimpleIcon,
  PlayIcon,
  ShuffleIcon,
  TrashIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useDeferredValue, useMemo, useState } from "react";
import { filterTracks } from "../lib/match";
import { Link, useNavigate, useParams } from "react-router";
import { Cover, type CoverKind } from "../components/Cover";
import { NamePlaylistDialog } from "../components/Dialogs";
import { IconButton, PlayDisc } from "../components/IconButton";
import { Modal } from "../components/Modal";
import { EmptyState, PageHeader } from "../components/Page";
import { TrackList } from "../components/TrackList";
import { useT } from "../i18n";
import { shuffled } from "../lib/format";
import { paths } from "../lib/routes";
import type { Track } from "../lib/types";
import { usePlayer } from "../player/player";
import type { PlaySource } from "../player/source";
import { useLibrary } from "../stores/library";
import { useOffline, useOfflineProgress } from "../stores/offline";

interface Props {
  kind: CoverKind;
}

/** Playlist, Favorites and History share one layout. */
export default function Collection({ kind }: Props) {
  const { id } = useParams();
  const navigate = useNavigate();
  // Only what this page shows: subscribing to the whole library re-rendered a 200-song list on every play
  // (the history changes each time a song starts).
  const playlist = useLibrary((s) => (kind === "playlist" ? s.playlists.find((p) => p.id === id) : undefined));
  const source = useLibrary((s) => (kind === "favorites" ? s.favorites : kind === "history" ? s.history : null));
  const libStatus = useLibrary((s) => s.status);
  const renamePlaylist = useLibrary((s) => s.renamePlaylist);
  const deletePlaylist = useLibrary((s) => s.deletePlaylist);
  const playList = usePlayer((s) => s.playList);
  const toggle = usePlayer((s) => s.toggle);
  const queue = usePlayer((s) => s.queue);
  const status = usePlayer((s) => s.status);
  const [renaming, setRenaming] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [confirmRemoveDownloads, setConfirmRemoveDownloads] = useState(false);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const offlineOn = useOffline((s) => s.available);
  const offlineEntries = useOffline((s) => s.entries);
  const offlineQueue = useOffline((s) => s.queue);
  const offlineCurrent = useOffline((s) => s.current);
  const t = useT();

  const tracks: Track[] = useMemo(
    () =>
      source ??
      (kind === "offline"
        ? Object.values(offlineEntries)
            .sort((a, b) => b.at - a.at)
            .map((e) => e.track)
        : (playlist?.tracks ?? [])),
    [source, kind, offlineEntries, playlist],
  );
  const playSource = useMemo<PlaySource | undefined>(
    () =>
      kind === "playlist"
        ? { kind, id: playlist?.id ?? "", name: playlist?.name ?? "" }
        : kind === "identified"
          ? undefined // that list has its own page
          : { kind },
    [kind, playlist?.id, playlist?.name],
  );
  const findQuery = deferredQuery.trim();
  const shown = useMemo(() => (findQuery ? filterTracks(tracks, findQuery) : tracks), [tracks, findQuery]);
  const name =
    kind === "favorites"
      ? t.nav.favorites
      : kind === "history"
        ? t.nav.recentlyPlayed
        : kind === "offline"
          ? t.offline.library
          : (playlist?.name ?? "");
  const label =
    kind === "playlist"
      ? t.collection.labelPlaylist
      : kind === "favorites"
        ? t.collection.labelFavorites
        : kind === "offline"
          ? t.offline.label
          : t.collection.labelHistory;

  // Offline: how much of this list is on the phone, or on its way.
  const downloadedHere = tracks.filter((x) => offlineEntries[x.id]);
  const pendingIds = new Set([...offlineQueue.map((x) => x.id), offlineCurrent?.id]);
  const pendingHere = tracks.filter((x) => pendingIds.has(x.id) && !offlineEntries[x.id]).length;
  const allDownloaded = tracks.length > 0 && downloadedHere.length === new Set(tracks.map((x) => x.id)).size;

  if (kind === "playlist" && !playlist) {
    if (libStatus !== "ready") return <PageHeader />;
    return (
      <>
        <PageHeader />
        <EmptyState
          icon={<MagnifyingGlassIcon size={28} />}
          title={t.collection.notFoundTitle}
          body={t.collection.notFoundBody}
          action={
            <Link to={paths.library} className="mt-2 h-11 rounded-full bg-surface-3 px-6 text-sm leading-[44px] font-medium">
              {t.collection.goToLibrary}
            </Link>
          }
        />
      </>
    );
  }

  const total = tracks.reduce((sum, t) => sum + (t.duration || 0), 0);
  // The queue holds exactly these tracks, so this collection is the current playback context.
  const isThisPlaying = sameTracks(tracks, queue);
  const playing = isThisPlaying && (status === "playing" || status === "loading");

  return (
    <div className="pb-8">
      <PageHeader title={name} mobileOnly />

      <div className="relative">
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 -top-20 h-72 bg-linear-to-b from-accent-soft to-transparent" />
        <div className="relative flex flex-col items-center gap-5 px-4 pt-2 pb-6 md:flex-row md:items-end md:gap-6 md:px-6 md:pt-10">
          <Cover
            kind={kind}
            tracks={tracks}
            iconSize={64}
            className="size-44 shrink-0 rounded-[18px] shadow-[0_24px_60px_rgb(0_0_0/0.4)] md:size-52"
          />
          <div className="flex min-w-0 flex-col items-center gap-2 text-center md:items-start md:text-left">
            <span className="hidden text-xs font-medium text-fg-2 md:block">{label}</span>
            <h1 className="max-w-full text-[28px] leading-[1.1] font-bold tracking-tight break-words md:text-5xl lg:text-6xl">{name}</h1>
            <p className="font-mono text-[13px] text-fg-2">
              {t.common.tracks(tracks.length)}
              {total > 0 && <> · {t.time.total(total)}</>}
            </p>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2 px-4 pb-4 md:px-6">
        <PlayDisc
          label={playing ? t.common.pause : t.common.playX(name)}
          px={56}
          disabled={!tracks.length}
          onClick={() => (isThisPlaying ? toggle() : playList(tracks, 0, playSource))}
        >
          {playing ? <PauseIcon size={24} weight="fill" /> : <PlayIcon size={24} weight="fill" />}
        </PlayDisc>
        <IconButton
          label={t.collection.shuffle}
          size="lg"
          disabled={!tracks.length}
          onClick={() => {
            const order = shuffled(tracks);
            playList(order, 0, playSource);
          }}
        >
          <ShuffleIcon size={24} />
        </IconButton>
        {offlineOn && tracks.length > 0 && (
          <DownloadButton
            downloaded={downloadedHere.length}
            pending={pendingHere}
            all={allDownloaded}
            onDownload={() => useOffline.getState().download(tracks)}
            onRemove={() => setConfirmRemoveDownloads(true)}
          />
        )}
        {kind === "playlist" && (
          <IconButton label={t.collection.more} size="lg" onClick={() => setMoreOpen(true)}>
            <DotsThreeIcon size={26} weight="bold" />
          </IconButton>
        )}
      </div>

      {tracks.length >= 8 && (
        <div className="px-4 pb-2 md:px-6">
          <label className="flex h-10 items-center gap-2 rounded-full bg-surface-2 px-4 ring-1 ring-line focus-within:ring-accent">
            <MagnifyingGlassIcon size={17} className="shrink-0 text-fg-3" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && setQuery("")}
              placeholder={t.collection.findIn}
              aria-label={t.collection.findIn}
              enterKeyHint="search"
              className="min-w-0 flex-1 bg-transparent text-[15px] placeholder:text-fg-3 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
              <>
                <span className="shrink-0 font-mono text-xs text-fg-3 tabular-nums">{t.collection.found(shown.length, tracks.length)}</span>
                <button type="button" onClick={() => setQuery("")} aria-label={t.search.clear} className="grid size-7 shrink-0 place-items-center rounded-full text-fg-2 hover:text-fg">
                  <XIcon size={15} weight="bold" />
                </button>
              </>
            )}
          </label>
        </div>
      )}

      <div className="px-2 md:px-3">
        {tracks.length > 0 && shown.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-fg-2">{t.collection.nothingFound(query.trim())}</p>
        ) : tracks.length > 0 ? (
          // Filtered: playing a row plays the whole list from that song.
          <TrackList tracks={shown} context={shown === tracks ? undefined : tracks} resetKey={findQuery} playlistId={playlist?.id} source={playSource} showAlbum />
        ) : (
          <EmptyState
            icon={<MagnifyingGlassIcon size={28} />}
            title={kind === "history" ? t.collection.emptyHistory : kind === "offline" ? t.offline.emptyTitle : t.collection.empty}
            body={
              kind === "offline"
                ? t.offline.emptyBody
                : kind === "favorites"
                ? t.collection.emptyFavoritesBody
                : kind === "history"
                  ? t.collection.emptyHistoryBody
                  : t.collection.emptyPlaylistBody
            }
            action={
              <Link to={paths.search} className="mt-2 h-11 rounded-full bg-accent px-6 text-sm leading-[44px] font-semibold text-accent-ink">
                {t.common.searchMusic}
              </Link>
            }
          />
        )}
      </div>

      <Modal open={confirmRemoveDownloads} onClose={() => setConfirmRemoveDownloads(false)} title={t.offline.removeAllTitle}>
        <p className="text-sm text-fg-2">{t.offline.removeAllBody(downloadedHere.length)}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setConfirmRemoveDownloads(false)}
            className="h-11 rounded-full px-5 text-sm font-medium text-fg-2 hover:text-fg"
          >
            {t.common.cancel}
          </button>
          <button
            type="button"
            onClick={() => {
              setConfirmRemoveDownloads(false);
              void useOffline.getState().remove(downloadedHere.map((x) => x.id));
            }}
            className="h-11 rounded-full bg-danger px-6 text-sm font-semibold text-white"
          >
            {t.offline.removeAction}
          </button>
        </div>
      </Modal>

      {playlist && (
        <>
          <Modal open={moreOpen} onClose={() => setMoreOpen(false)} title={playlist.name}>
            <div className="flex flex-col">
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  setRenaming(true);
                }}
                className="flex items-center gap-3 rounded-xl px-3 py-3 text-left hover:bg-surface-3"
              >
                <PencilSimpleIcon size={18} className="text-fg-2" /> {t.collection.rename}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  setConfirmDelete(true);
                }}
                className="flex items-center gap-3 rounded-xl px-3 py-3 text-left text-danger hover:bg-surface-3"
              >
                <TrashIcon size={18} /> {t.collection.deletePlaylist}
              </button>
            </div>
          </Modal>

          <NamePlaylistDialog
            open={renaming}
            initial={playlist.name}
            title={t.collection.renameTitle}
            action={t.collection.save}
            onClose={() => setRenaming(false)}
            onSubmit={(n) => {
              void renamePlaylist(playlist.id, n);
              setRenaming(false);
            }}
          />

          <Modal open={confirmDelete} onClose={() => setConfirmDelete(false)} title={t.collection.deleteTitle}>
            <p className="text-sm text-fg-2">
              {t.collection.deleteBody(playlist.name, playlist.tracks.length)}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmDelete(false)} className="h-11 rounded-full px-5 text-sm font-medium text-fg-2 hover:text-fg">
                {t.common.cancel}
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmDelete(false);
                  void deletePlaylist(playlist.id);
                  navigate(paths.library);
                }}
                className="h-11 rounded-full bg-danger px-6 text-sm font-semibold text-white"
              >
                {t.collection.delete}
              </button>
            </div>
          </Modal>
        </>
      )}
    </div>
  );
}

/** Download a whole list for offline listening; shows the progress, and offers removal once all of it is here. */
function DownloadButton({
  downloaded,
  pending,
  all,
  onDownload,
  onRemove,
}: {
  downloaded: number;
  pending: number;
  all: boolean;
  onDownload: () => void;
  onRemove: () => void;
}) {
  const t = useT();
  const fraction = useOfflineProgress((s) => s.fraction);
  if (pending > 0) {
    const total = downloaded + pending;
    return (
      <span className="flex h-11 items-center gap-2 rounded-full px-3 text-[13px] font-medium text-fg-2 ring-1 ring-line" role="status">
        <span className="relative grid size-5 place-items-center">
          <svg viewBox="0 0 20 20" className="size-5 -rotate-90" aria-hidden="true">
            <circle cx="10" cy="10" r="8" fill="none" strokeWidth="2.5" className="stroke-surface-4" />
            <circle
              cx="10"
              cy="10"
              r="8"
              fill="none"
              strokeWidth="2.5"
              strokeLinecap="round"
              className="stroke-accent"
              strokeDasharray={`${((downloaded + fraction) / total) * 50.3} 50.3`}
            />
          </svg>
        </span>
        {t.offline.downloading(downloaded, total)}
      </span>
    );
  }
  return (
    <IconButton
      label={all ? t.offline.allDownloaded : t.offline.downloadAll}
      size="lg"
      active={all}
      onClick={all ? onRemove : onDownload}
    >
      <ArrowCircleDownIcon size={26} weight={all ? "fill" : "regular"} />
    </IconButton>
  );
}

/** Whether the queue holds exactly these tracks (a Set: 200 × 200 comparisons added up on a slow phone). */
function sameTracks(tracks: Track[], queue: Track[]): boolean {
  if (!tracks.length || queue.length !== tracks.length) return false;
  const ids = new Set(tracks.map((x) => x.id));
  return queue.every((x) => ids.has(x.id));
}
