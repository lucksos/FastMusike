import { DevicesIcon, XIcon } from "@phosphor-icons/react";
import { useT } from "../i18n";
import { formatTime } from "../lib/format";
import { useSync } from "../stores/sync";
import { Artwork } from "./Artwork";

/** "Continue from where you stopped on <phone>": another phone played more recently than this one (FastMusike). */
export function HandoffCard() {
  const offer = useSync((s) => s.offer);
  const accept = useSync((s) => s.acceptOffer);
  const dismiss = useSync((s) => s.dismissOffer);
  const t = useT();
  const song = offer?.queue[offer.index];
  if (!offer || !song) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(140px+env(safe-area-inset-bottom))] z-[59] flex justify-center px-4 md:bottom-28">
      <div
        role="dialog"
        aria-label={t.sync.continueFrom(offer.device)}
        className="pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-[20px] border border-line-strong bg-surface-3 p-2.5 shadow-[0_8px_30px_rgb(0_0_0/0.35)]"
      >
        <Artwork src={song.thumb} className="size-12 shrink-0 rounded-[10px]" />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1 truncate text-xs text-fg-2">
            <DevicesIcon size={14} className="shrink-0" /> {t.sync.continueFrom(offer.device)}
          </p>
          <p className="truncate text-sm font-medium">{song.title}</p>
          <p className="truncate text-xs text-fg-2">
            {song.artist} · {formatTime(offer.position)}
          </p>
        </div>
        <button
          type="button"
          onClick={accept}
          className="h-9 shrink-0 rounded-full bg-accent px-4 text-[13px] font-semibold text-accent-ink transition-transform active:scale-95"
        >
          {t.sync.continue}
        </button>
        <button type="button" onClick={dismiss} aria-label={t.sync.notNow} className="grid size-9 shrink-0 place-items-center rounded-full text-fg-2 hover:bg-surface-4">
          <XIcon size={16} />
        </button>
      </div>
    </div>
  );
}
