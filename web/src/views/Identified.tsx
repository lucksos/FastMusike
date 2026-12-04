import {
  ListPlusIcon,
  TrashIcon,
  WaveformIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useState } from "react";
import { Artwork } from "../components/Artwork";
import { IconButton } from "../components/IconButton";
import { Modal } from "../components/Modal";
import { EmptyState, PageHeader } from "../components/Page";
import { useT } from "../i18n";
import type { IdentifiedSong } from "../lib/api";
import { cn } from "../lib/format";
import { songKey, useIdentify } from "../stores/identify";
import { fastDesktop } from "../lib/fastDesktop";

/** Songs identified by listening (in the app or from the Quick Settings tile), newest first. */
export default function Identified() {
  const t = useT();
  const { history, resolving, play, save, remove, clear, start, available } =
    useIdentify();
  const [confirmClear, setConfirmClear] = useState(false);
  const when = (at: number) => {
    const d = new Date(at);
    return `${d.toLocaleDateString(t.locale, { day: "2-digit", month: "short" })} ${d.toLocaleTimeString(t.locale, { hour: "2-digit", minute: "2-digit" })}`;
  };

  return (
    <div className="pb-8">
      <PageHeader title={t.identify.library} />
      <div className="flex items-center gap-3 px-4 pt-2 pb-4 md:px-6">
        <h1 className="flex-1 text-[28px] leading-tight font-semibold tracking-tight">
          {t.identify.library}
        </h1>
        {available && (
          <button
            type="button"
            onClick={() => void start()}
            className="flex h-10 items-center gap-2 rounded-full bg-accent pr-4 pl-3 text-sm font-semibold text-accent-ink"
          >
            <WaveformIcon size={18} weight="bold" /> {t.identify.button}
          </button>
        )}
        {history.length > 0 && (
          <IconButton
            label={t.identify.clear}
            onClick={() => setConfirmClear(true)}
          >
            <TrashIcon size={20} />
          </IconButton>
        )}
      </div>

      {available && (
        <p className="px-4 pb-3 text-xs text-fg-3 md:px-6">
          {fastDesktop ? t.identify.tileHintPc : t.identify.tileHint}
        </p>
      )}

      {history.length === 0 ? (
        <EmptyState
          icon={<WaveformIcon size={28} />}
          title={t.identify.empty}
          body={fastDesktop ? t.identify.emptyBodyPc : t.identify.emptyBody}
        />
      ) : (
        <ul className="flex flex-col px-2 md:px-3">
          {history.map((song: IdentifiedSong) => {
            const busy = resolving === songKey(song);
            return (
              <li
                key={`${songKey(song)}|${song.at}`}
                className="group relative flex items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-surface-2 md:px-3 [contain-intrinsic-size:auto_56px] [content-visibility:auto]"
              >
                <button
                  type="button"
                  onClick={() => void play(song)}
                  disabled={busy}
                  aria-label={t.common.playX(song.title)}
                  className="absolute inset-0 rounded-xl"
                />
                <Artwork
                  src={song.cover}
                  className={cn(
                    "pointer-events-none size-11 rounded-[10px]",
                    busy && "opacity-50",
                  )}
                />
                <span className="pointer-events-none min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium">
                    {song.title}
                  </span>
                  <span className="block truncate text-[13px] text-fg-2">
                    {song.artist} · {when(song.at)}
                  </span>
                </span>
                <span className="relative z-10 flex items-center">
                  <IconButton
                    label={t.identify.save}
                    size="sm"
                    onClick={() => void save(song)}
                  >
                    <ListPlusIcon size={19} />
                  </IconButton>
                  <IconButton
                    label={t.identify.remove}
                    size="sm"
                    onClick={() => remove(song)}
                  >
                    <XIcon size={17} />
                  </IconButton>
                </span>
              </li>
            );
          })}
        </ul>
      )}

      <Modal
        open={confirmClear}
        onClose={() => setConfirmClear(false)}
        title={t.identify.clear}
      >
        <p className="text-sm text-fg-2">{t.identify.confirmClear}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setConfirmClear(false)}
            className="h-11 rounded-full px-5 text-sm font-medium text-fg-2 hover:text-fg"
          >
            {t.common.cancel}
          </button>
          <button
            type="button"
            onClick={() => {
              setConfirmClear(false);
              clear();
            }}
            className="h-11 rounded-full bg-danger px-6 text-sm font-semibold text-white"
          >
            {t.identify.clear}
          </button>
        </div>
      </Modal>
    </div>
  );
}
