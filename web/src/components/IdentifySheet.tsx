import { WaveformIcon } from "@phosphor-icons/react";
import { useT } from "../i18n";
import { cn } from "../lib/format";
import { songKey, useIdentify } from "../stores/identify";
import { Artwork } from "./Artwork";
import { Modal } from "./Modal";
import { fastDesktop } from "../lib/fastDesktop";

/** The app's own "Identify song" screen: listening, then the song with Play and Save to playlist. */
export function IdentifySheet() {
  const t = useT();
  const { sheetOpen, status, result, resolving, close, start, play, save } =
    useIdentify();
  const listening = status === "listening" || status === "trying";
  const busy = !!result && resolving === songKey(result);
  const button =
    "h-11 rounded-full px-5 text-sm font-medium transition-transform active:scale-[0.97] disabled:opacity-50";

  return (
    <Modal open={sheetOpen} onClose={close} title={t.identify.button}>
      <div className="flex flex-col items-center gap-4 pt-2 text-center">
        {listening && (
          <>
            <span
              className="relative grid size-28 place-items-center"
              aria-hidden="true"
            >
              <span className="identify-ring absolute inset-0 rounded-full bg-accent/25" />
              <span className="identify-ring identify-ring-late absolute inset-0 rounded-full bg-accent/20" />
              <span className="relative grid size-20 place-items-center rounded-full bg-accent text-accent-ink">
                <WaveformIcon size={36} weight="bold" />
              </span>
            </span>
            <div role="status">
              <p className="text-lg font-semibold">
                {status === "trying" ? t.identify.trying : t.identify.listening}
                …
              </p>
              <p className="text-sm text-fg-2">{fastDesktop ? t.identify.listeningBodyPc : t.identify.listeningBody}</p>
            </div>
            <button
              type="button"
              onClick={close}
              className={cn(button, "text-fg-2 ring-1 ring-line")}
            >
              {t.common.cancel}
            </button>
          </>
        )}

        {status === "matched" && result && (
          <>
            <Artwork
              src={result.cover}
              className="size-40 rounded-[18px] shadow-[0_16px_40px_rgb(0_0_0/0.35)]"
              iconSize={40}
            />
            <div className="min-w-0">
              <p className="text-xl font-semibold tracking-tight">
                {result.title}
              </p>
              <p className="text-fg-2">
                {[result.artist, result.album, result.year]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void save(result)}
                className={cn(button, "text-fg ring-1 ring-line")}
              >
                {t.identify.save}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void play(result)}
                className={cn(
                  button,
                  "bg-accent px-6 font-semibold text-accent-ink",
                )}
              >
                {busy ? `${t.common.loading}…` : t.identify.play}
              </button>
            </div>
            <button
              type="button"
              onClick={() => void start()}
              className="text-sm font-medium text-fg-2 hover:text-fg"
            >
              {t.identify.again}
            </button>
          </>
        )}

        {(status === "nomatch" ||
          status === "error" ||
          status === "permission") && (
          <>
            <span
              className="grid size-20 place-items-center rounded-full bg-surface-3 text-fg-2"
              aria-hidden="true"
            >
              <WaveformIcon size={34} />
            </span>
            <div role="alert">
              <p className="text-lg font-semibold">
                {status === "nomatch"
                  ? t.identify.noMatch
                  : status === "permission"
                    ? t.identify.permission
                    : t.identify.error}
              </p>
              {status === "nomatch" && (
                <p className="text-sm text-fg-2">{t.identify.noMatchBody}</p>
              )}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={close}
                className={cn(button, "text-fg-2 ring-1 ring-line")}
              >
                {t.common.close}
              </button>
              <button
                type="button"
                onClick={() => void start()}
                className={cn(
                  button,
                  "bg-accent px-6 font-semibold text-accent-ink",
                )}
              >
                {t.identify.again}
              </button>
            </div>
          </>
        )}

        <p className="pt-1 text-[11px] text-fg-3">{t.identify.poweredBy}</p>
      </div>
    </Modal>
  );
}
