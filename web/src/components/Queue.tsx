import { DotsThreeVerticalIcon, QueueIcon, XIcon } from "@phosphor-icons/react";
import { memo } from "react";
import { pendingHeight, useProgressive } from "../hooks/useProgressive";
import { useT } from "../i18n";
import { cn, formatTime } from "../lib/format";
import type { Track } from "../lib/types";
import { usePlayer } from "../player/player";
import { useAskedBy } from "../stores/party";
import { useUi } from "../stores/ui";
import { Artwork } from "./Artwork";
import { Equalizer } from "./Brand";
import { PartyRow } from "./Party";
import { SourceLine, useSourceLine } from "./SourceLine";

/** Height of a queue row: 40px cover + 6px padding above and below. */
const QUEUE_ROW = 52;

/**
 * One queue row, memoized: the queue can hold hundreds of songs and the list re-renders whenever the current song
 * or the queue changes; only the rows whose song or position changed are redrawn.
 */
const QueueRow = memo(function QueueRow({
  track,
  index,
  isCurrent,
  live,
  onJump,
  onRemove,
}: {
  track: Track;
  index: number;
  isCurrent: boolean;
  live: boolean;
  onJump: (i: number) => void;
  onRemove: (i: number) => void;
}) {
  const t = useT();
  const openMenu = useUi((s) => s.openMenu);
  const askedBy = useAskedBy(track.id);
  // The song's menu (save in playlists, favorites, play next...), as in any song list.
  const more = (
    <button
      type="button"
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        openMenu({ track, x: r.right - 256, y: r.bottom + 6 });
      }}
      aria-label={t.trackList.moreFor(track.title)}
      title={t.trackList.more}
      className="relative z-10 hidden size-8 shrink-0 place-items-center rounded-full text-fg-2 hover:bg-surface-4 hover:text-fg group-hover:grid max-md:grid"
    >
      <DotsThreeVerticalIcon size={18} weight="bold" />
    </button>
  );
  return (
    <li
      className={cn(
        "group relative flex items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-surface-3",
        !isCurrent && "[contain-intrinsic-size:auto_52px] [content-visibility:auto]",
      )}
    >
      <button type="button" onClick={() => onJump(index)} className="absolute inset-0 rounded-xl" aria-label={t.common.playX(track.title)} />
      <Artwork src={track.thumb} className="pointer-events-none size-10 rounded-[8px]" />
      <div className="pointer-events-none min-w-0 flex-1">
        <p className={cn("truncate text-sm font-medium", isCurrent ? "text-accent-text" : "text-fg")}>{track.title}</p>
        <p className="truncate text-xs text-fg-2">
          {askedBy && <span className="font-medium text-accent-text">{t.party.askedBy(askedBy)} · </span>}
          {track.artist}
        </p>
      </div>
      {isCurrent ? (
        <>
          <Equalizer live={live} className="mr-2" />
          {more}
        </>
      ) : (
        <>
          {more}
          <span className="pointer-events-none font-mono text-xs text-fg-3 tabular-nums group-hover:hidden max-md:hidden">
            {track.duration ? formatTime(track.duration) : ""}
          </span>
          <button
            type="button"
            onClick={() => onRemove(index)}
            aria-label={t.queue.removeX(track.title)}
            title={t.queue.remove}
            className="relative z-10 hidden size-8 place-items-center rounded-full text-fg-2 hover:bg-surface-4 hover:text-fg group-hover:grid max-md:grid"
          >
            <XIcon size={16} />
          </button>
        </>
      )}
    </li>
  );
});

export function QueueList({ compact = false, onCloseSheet }: { compact?: boolean; onCloseSheet?: () => void }) {
  const t = useT();
  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const live = usePlayer((s) => s.status === "playing" || s.status === "loading");
  const jumpTo = usePlayer((s) => s.jumpTo);
  const removeAt = usePlayer((s) => s.removeAt);
  const clearUpcoming = usePlayer((s) => s.clearUpcoming);
  const autoRadio = usePlayer((s) => s.autoRadio);
  const setAutoRadio = usePlayer((s) => s.setAutoRadio);

  const hasSource = useSourceLine() !== null;

  const current = queue[index];
  const upcomingCount = Math.max(0, queue.length - index - 1);
  // Hundreds of songs: the first ones at once, the rest between frames.
  const shown = useProgressive(upcomingCount, 14, 30);

  if (!current) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
        <span className="grid size-14 place-items-center rounded-[14px] bg-surface-3 text-fg-3">
          <QueueIcon size={26} />
        </span>
        <p className="font-medium">{t.queue.emptyTitle}</p>
        <p className="max-w-[28ch] text-sm text-fg-2">{t.queue.emptyBody}</p>
        <PartyRow className="mt-4 w-full" />
      </div>
    );
  }

  return (
    <div className={cn("flex flex-col gap-4", compact ? "" : "pb-4")}>
      <PartyRow className="mx-2" />
      <section>
        <h3 className="px-2 pb-1.5 text-xs font-medium text-fg-3">
          {hasSource ? <SourceLine onCloseSheet={onCloseSheet} /> : t.queue.nowPlaying}
        </h3>
        <ul>
          <QueueRow track={current} index={index} isCurrent live={live} onJump={jumpTo} onRemove={removeAt} />
        </ul>
      </section>

      <section>
        <div className="flex items-center justify-between px-2 pb-1.5">
          <h3 className="text-xs font-medium text-fg-3">
            {t.queue.upNext} <span className="font-mono">{upcomingCount}</span>
          </h3>
          {upcomingCount > 0 && (
            <button type="button" onClick={clearUpcoming} className="text-xs font-medium text-fg-2 hover:text-fg">
              {t.queue.clear}
            </button>
          )}
        </div>
        {upcomingCount ? (
          <ul>
            {queue.slice(index + 1, index + 1 + shown).map((track, k) => (
              <QueueRow
                key={`${track.id}-${index + 1 + k}`}
                track={track}
                index={index + 1 + k}
                isCurrent={false}
                live={false}
                onJump={jumpTo}
                onRemove={removeAt}
              />
            ))}
            {shown < upcomingCount && <li aria-hidden="true" style={{ height: pendingHeight(upcomingCount, shown, QUEUE_ROW) }} />}
          </ul>
        ) : (
          <p className="px-2 text-sm text-fg-2">
            {t.queue.nothingQueued} {autoRadio ? t.queue.radioContinues : ""}
          </p>
        )}
      </section>

      <label className="mx-2 flex cursor-pointer items-center justify-between gap-3 rounded-xl bg-surface-1 px-3 py-2.5 ring-1 ring-line">
        <span>
          <span className="block text-sm font-medium">{t.queue.autoRadio}</span>
          <span className="block text-xs text-fg-2">{t.queue.autoRadioBody}</span>
        </span>
        <input
          type="checkbox"
          checked={autoRadio}
          onChange={(e) => setAutoRadio(e.target.checked)}
          className="peer sr-only"
        />
        <span
          aria-hidden="true"
          className={cn(
            "relative h-6 w-10 shrink-0 rounded-full transition-colors duration-200 peer-focus-visible:outline-2 peer-focus-visible:outline-accent",
            autoRadio ? "bg-accent" : "bg-surface-4",
          )}
        >
          <span
            className={cn(
              "absolute top-1 left-1 size-4 rounded-full transition-transform duration-200 ease-out-expo",
              autoRadio ? "translate-x-4 bg-accent-ink" : "bg-fg-2",
            )}
          />
        </span>
      </label>
    </div>
  );
}
