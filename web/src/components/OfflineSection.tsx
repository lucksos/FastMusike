import { ArrowCircleDownIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { useT } from "../i18n";
import { cn } from "../lib/format";
import { formatBytes, useOffline, useOfflineProgress, usedBytes } from "../stores/offline";

/** Settings > Offline songs: where they are kept (internal storage or SD card), space, and the download queue. */
export function OfflineSection() {
  const t = useT();
  const { available, entries, queue, current, volume, volumes, moving, setVolume, cancelAll, remove } = useOffline();
  const fraction = useOfflineProgress((s) => s.fraction);
  const [confirmDelete, setConfirmDelete] = useState(false);
  if (!available) return null;

  const count = Object.keys(entries).length;
  const internal = volumes.find((v) => v.index === 0);
  const sd = volumes.find((v) => v.index > 0);
  const option = (on: boolean, disabled = false) =>
    cn(
      "flex flex-1 flex-col items-center rounded-full px-3 py-1.5 text-[13px] font-medium transition-colors",
      on ? "bg-surface-4 text-fg shadow-[inset_0_1px_0_var(--highlight)]" : "text-fg-2",
      disabled && "opacity-40",
    );

  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex items-center gap-1.5 text-xs font-medium text-fg-3">
        <ArrowCircleDownIcon size={14} /> {t.offline.title}
      </h3>
      <div className="flex flex-col gap-3 rounded-[16px] bg-surface-1 p-4 ring-1 ring-line">
        <p className="text-sm">{count ? t.offline.used(count, formatBytes(usedBytes(entries))) : t.offline.nothing}</p>

        <div className="flex flex-col gap-1.5">
          <p className="text-[13px] text-fg-2">{t.offline.storage}</p>
          <div role="radiogroup" aria-label={t.offline.storage} className="flex rounded-full bg-surface-2 p-1 ring-1 ring-line">
            <button type="button" role="radio" aria-checked={volume === 0} disabled={!!moving} onClick={() => void setVolume(0)} className={option(volume === 0)}>
              {t.offline.internal}
              {internal && <span className="text-[11px] font-normal text-fg-3">{t.offline.free(formatBytes(internal.free))}</span>}
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={!!sd && volume === sd.index}
              disabled={!sd || !!moving}
              onClick={() => sd && void setVolume(sd.index)}
              className={option(!!sd && volume === sd.index, !sd)}
            >
              {t.offline.sdCard}
              <span className="text-[11px] font-normal text-fg-3">{sd ? t.offline.free(formatBytes(sd.free)) : t.offline.noSd}</span>
            </button>
          </div>
          {moving && <p className="text-xs text-fg-2">{t.offline.moving(moving.done, moving.total)}…</p>}
        </div>

        {current && (
          <div className="flex flex-col gap-1.5">
            <p className="truncate text-xs text-fg-2">
              {t.offline.now(current.title, Math.round(fraction * 100))}
              {queue.length > 0 && <> · {t.offline.waiting(queue.length)}</>}
            </p>
            <span className="h-1 overflow-hidden rounded-full bg-surface-4">
              <span className="block h-full w-full origin-left bg-accent" style={{ transform: `scaleX(${fraction})` }} />
            </span>
            <button type="button" onClick={cancelAll} className="self-start text-[13px] font-medium text-fg-2 hover:text-fg">
              {t.offline.cancel}
            </button>
          </div>
        )}

        <p className="text-xs text-fg-3">{t.offline.hiddenNote}</p>

        {count > 0 &&
          (confirmDelete ? (
            <div className="flex flex-wrap items-center gap-2">
              <p className="w-full text-sm text-danger">{t.offline.confirmDeleteAll(count)}</p>
              <button type="button" onClick={() => setConfirmDelete(false)} className="h-9 rounded-full px-4 text-[13px] font-medium text-fg-2">
                {t.common.cancel}
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmDelete(false);
                  void remove(Object.keys(entries));
                }}
                className="h-9 rounded-full bg-danger px-4 text-[13px] font-semibold text-white"
              >
                {t.offline.deleteAll}
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirmDelete(true)} className="self-start text-[13px] font-medium text-danger">
              {t.offline.deleteAll}
            </button>
          ))}
      </div>
    </section>
  );
}
