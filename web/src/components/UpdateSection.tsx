import { ArrowCircleUpIcon } from "@phosphor-icons/react";
import { useT } from "../i18n";
import { updater } from "../lib/api";
import { cn } from "../lib/format";
import { useUpdate } from "../stores/update";
import { SwitchRow } from "./CustomizeSection";

/** Settings > Updates: FastMusike's own updates from GitHub (Android only; nothing is shown elsewhere). */
export function UpdateSection() {
  const t = useT();
  const { installed, status, info, progress, failure, check, install, openInBrowser } = useUpdate();
  const { web, quickOn, quickStatus, quickProgress, quickFailure, setQuickOn, applyQuick, resetQuick } = useUpdate();
  if (!updater) return null;
  const versionOf = (build: number) => (installed ? installed.replace(/fast\.\d+$/, `fast.${build}`) : `fast.${build}`);

  const busy = status === "checking" || status === "downloading" || status === "opening";
  const line =
    status === "checking"
      ? `${t.updates.checking}…`
      : status === "upToDate"
        ? t.updates.upToDate
        : status === "downloading"
          ? t.updates.downloading(Math.round(progress * 100))
          : status === "opening"
            ? `${t.updates.opening}…`
            : status === "needsPermission"
              ? t.updates.needsPermission
              : status === "error"
                ? failure || t.updates.failed
                : info
                  ? t.updates.available(info.version)
                  : null;

  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex items-center gap-1.5 text-xs font-medium text-fg-3">
        <ArrowCircleUpIcon size={14} /> {t.updates.title}
      </h3>
      <div className="flex flex-col gap-3 rounded-[16px] bg-surface-1 p-4 ring-1 ring-line">
        {installed && <p className="font-mono text-[13px] text-fg-2 tabular-nums">{t.updates.installed(installed)}</p>}
        {line && <p className={cn("text-sm", status === "error" ? "text-danger" : "text-fg")}>{line}</p>}
        {status === "downloading" && (
          <span className="h-1 overflow-hidden rounded-full bg-surface-4">
            <span className="block h-full w-full origin-left bg-accent" style={{ transform: `scaleX(${progress})` }} />
          </span>
        )}
        {info?.notes && (status === "available" || status === "needsPermission") && (
          <details className="text-xs text-fg-2">
            <summary className="cursor-pointer text-fg-2">{t.updates.whatsNew}</summary>
            <p className="mt-1.5 whitespace-pre-line">{info.notes}</p>
          </details>
        )}
        {updater?.manualInstall && <p className="text-xs text-fg-2">{t.updates.manualBody}</p>}
        <div className="flex flex-wrap gap-2">
          {info && status !== "upToDate" ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void install()}
              className="h-9 rounded-full bg-accent px-4 text-[13px] font-semibold text-accent-ink transition-transform active:scale-95 disabled:opacity-60"
            >
              {updater?.manualInstall ? t.updates.openRelease : t.updates.install}
            </button>
          ) : null}
          {info && status === "error" && failure ? (
            <button
              type="button"
              onClick={openInBrowser}
              className="h-9 rounded-full px-4 text-[13px] font-medium text-fg ring-1 ring-line transition-colors hover:bg-surface-3"
            >
              {t.updates.browser}
            </button>
          ) : null}
          <button
            type="button"
            disabled={busy}
            onClick={() => void check(true)}
            className="h-9 rounded-full px-4 text-[13px] font-medium text-fg-2 ring-1 ring-line transition-colors hover:text-fg disabled:opacity-60"
          >
            {t.updates.check}
          </button>
        </div>
        {web && (
          <div className="-mx-4 mt-1 flex flex-col gap-2 border-t border-line pt-2">
            <div className="px-1">
              <SwitchRow label={t.updates.quickTitle} body={t.updates.quickBody} checked={quickOn} onChange={setQuickOn} />
            </div>
            <div className="flex flex-col gap-2 px-4">
              {web.running > web.apk && (
                <p className="text-xs text-fg-2">{t.updates.quickRunning(versionOf(web.running), `fast.${web.apk}`)}</p>
              )}
              {quickStatus === "fetching" && (
                <>
                  <p className="text-sm">{t.updates.quickFetching(Math.round(quickProgress * 100))}</p>
                  <span className="h-1 overflow-hidden rounded-full bg-surface-4">
                    <span className="block h-full w-full origin-left bg-accent" style={{ transform: `scaleX(${quickProgress})` }} />
                  </span>
                </>
              )}
              {quickStatus === "error" && quickFailure && <p className="text-sm text-danger">{t.updates.quickFailed(quickFailure)}</p>}
              {web.ready > 0 && quickStatus !== "fetching" && (
                <>
                  <p className="text-sm">{t.updates.quickReady(versionOf(web.ready))}</p>
                  <div className="flex flex-col gap-1">
                    <button
                      type="button"
                      onClick={() => void applyQuick()}
                      className="h-9 self-start rounded-full bg-accent px-4 text-[13px] font-semibold text-accent-ink transition-transform active:scale-95"
                    >
                      {t.updates.quickApply}
                    </button>
                    <span className="text-xs text-fg-2">{t.updates.quickApplyHint}</span>
                  </div>
                </>
              )}
              {(web.running > 0 || web.ready > 0) && (
                <div className="flex flex-col gap-1 pb-1">
                  <button
                    type="button"
                    onClick={() => void resetQuick()}
                    className="h-9 self-start rounded-full px-4 text-[13px] font-medium text-fg-2 ring-1 ring-line transition-colors hover:text-fg"
                  >
                    {t.updates.quickReset}
                  </button>
                  <span className="text-xs text-fg-2">{t.updates.quickResetHint}</span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
