import { GoogleDriveLogoIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { useT } from "../i18n";
import { cn } from "../lib/format";
import { useDrive } from "../stores/drive";
import { useSync } from "../stores/sync";
import { offerImport } from "./BackupSection";

/** Settings > Google Drive backup: connect, back up now, automatic backups, and restore through the import flow. */
export function DriveSection() {
  const t = useT();
  const d = useDrive();
  const sync = useSync();
  const [picking, setPicking] = useState(false);
  if (!d.available) return null;

  const busy = d.status !== "idle";
  const when = (iso: string) => {
    const date = new Date(iso);
    return `${date.toLocaleDateString(t.locale)} ${date.toLocaleTimeString(t.locale, { hour: "2-digit", minute: "2-digit" })}`;
  };
  const button = "h-9 rounded-full px-4 text-[13px] font-medium ring-1 ring-line transition-colors disabled:opacity-50";

  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex items-center gap-1.5 text-xs font-medium text-fg-3">
        <GoogleDriveLogoIcon size={14} /> {t.drive.title}
      </h3>
      <div className="flex flex-col gap-3 rounded-[16px] bg-surface-1 p-4 ring-1 ring-line">
        <p className="text-sm text-fg-2">{t.drive.body}</p>

        {!d.connected ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void d.connect()}
            className="h-10 self-start rounded-full bg-accent px-5 text-[13px] font-semibold text-accent-ink disabled:opacity-60"
          >
            {d.status === "connecting" ? `${t.drive.connecting}…` : t.drive.connect}
          </button>
        ) : (
          <>
            <p className="text-sm">{d.lastBackup ? t.drive.lastBackup(when(d.lastBackup)) : t.drive.never}</p>

            <label className="flex cursor-pointer items-center justify-between gap-3">
              <span>
                <span className="block text-sm font-medium">{t.drive.auto}</span>
                <span className="block text-xs text-fg-2">{t.drive.autoBody}</span>
              </span>
              <input type="checkbox" checked={d.auto} onChange={(e) => d.setAuto(e.target.checked)} className="size-5 accent-[var(--accent)]" />
            </label>

            {sync.available && (
              <div className="flex flex-col gap-3 border-t border-line pt-3">
                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <span>
                    <span className="block text-sm font-medium">{t.sync.playlists}</span>
                    <span className="block text-xs text-fg-2">{t.sync.playlistsBody}</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={sync.playlists}
                    onChange={(e) => sync.setPlaylists(e.target.checked)}
                    className="size-5 shrink-0 accent-[var(--accent)]"
                  />
                </label>
                {sync.playlists && (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs text-fg-2">
                      {sync.syncing ? `${t.sync.syncing}…` : sync.lastSync ? t.sync.last(when(new Date(sync.lastSync).toISOString())) : t.sync.never}
                    </span>
                    <button
                      type="button"
                      disabled={sync.syncing}
                      onClick={() => void sync.syncNow(true)}
                      className={cn(button, "shrink-0 text-fg")}
                    >
                      {t.sync.now}
                    </button>
                  </div>
                )}
                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <span>
                    <span className="block text-sm font-medium">{t.sync.handoff}</span>
                    <span className="block text-xs text-fg-2">{t.sync.handoffBody}</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={sync.handoff}
                    onChange={(e) => sync.setHandoff(e.target.checked)}
                    className="size-5 shrink-0 accent-[var(--accent)]"
                  />
                </label>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={() => void d.backupNow()} className={cn(button, "bg-accent text-accent-ink ring-0")}>
                {d.status === "backingUp" ? `${t.drive.backingUp}…` : t.drive.backupNow}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setPicking(true);
                  void d.listBackups();
                }}
                className={cn(button, "text-fg")}
              >
                {t.drive.restore}
              </button>
              <button type="button" disabled={busy} onClick={() => void d.disconnect()} className={cn(button, "text-fg-2")}>
                {t.drive.disconnect}
              </button>
            </div>

            {picking && (
              <div className="flex flex-col gap-1 rounded-[12px] bg-surface-2 p-2">
                <p className="px-2 pt-1 pb-1 text-xs text-fg-2">
                  {d.status === "listing" ? `${t.drive.loading}…` : d.backups?.length ? t.drive.pick : t.drive.none}
                </p>
                {d.status !== "listing" &&
                  d.backups?.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        const backup = await d.fetchBackup(b);
                        if (!backup) return;
                        setPicking(false);
                        offerImport(backup, `Google Drive · ${when(b.modifiedTime)}`);
                      }}
                      className="flex items-center justify-between rounded-[10px] px-2 py-2 text-left text-sm hover:bg-surface-3 disabled:opacity-50"
                    >
                      <span>{when(b.modifiedTime)}</span>
                      <span className="font-mono text-xs text-fg-3">{Math.max(1, Math.round(b.size / 1024))} KB</span>
                    </button>
                  ))}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
