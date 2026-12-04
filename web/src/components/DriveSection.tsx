import { ArchiveIcon, ArrowsClockwiseIcon, DevicesIcon, GoogleDriveLogoIcon, PlayCircleIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { useT } from "../i18n";
import { syncBridge } from "../lib/api";
import { cn } from "../lib/format";
import { useDrive } from "../stores/drive";
import { useSync } from "../stores/sync";
import { offerImport } from "./BackupSection";

/**
 * Settings > Google Drive, in three parts that each say what they do: backups (full copies to restore from), sync
 * between devices, and continue where you left off. Every date says whose it is (this device's).
 */
export function DriveSection() {
  const t = useT();
  const d = useDrive();
  const sync = useSync();
  const [picking, setPicking] = useState(false);
  // How the other devices name this one ("Realme RMX3201", the computer's name on Windows).
  const [deviceName, setDeviceName] = useState("");
  useEffect(() => {
    void syncBridge?.deviceName().then(setDeviceName).catch(() => {});
  }, []);
  if (!d.available) return null;

  const busy = d.status !== "idle";
  const when = (iso: string) => {
    const date = new Date(iso);
    return `${date.toLocaleDateString(t.locale)} ${date.toLocaleTimeString(t.locale, { hour: "2-digit", minute: "2-digit" })}`;
  };
  const button = "h-9 rounded-full px-4 text-[13px] font-medium ring-1 ring-line transition-colors disabled:opacity-50";

  const toggle = (checked: boolean, onChange: (v: boolean) => void) => (
    <input
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="mt-0.5 size-5 shrink-0 accent-[var(--accent)]"
    />
  );
  const block = "flex flex-col gap-3 border-t border-line pt-4";
  const heading = "flex items-center gap-1.5 text-sm font-semibold";

  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex items-center gap-1.5 text-xs font-medium text-fg-3">
        <GoogleDriveLogoIcon size={14} /> {t.drive.title}
      </h3>
      <div className="flex flex-col gap-4 rounded-[16px] bg-surface-1 p-4 ring-1 ring-line">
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
            {deviceName && (
              <p className="flex items-start gap-2 rounded-[12px] bg-surface-2 px-3 py-2 text-sm">
                <DevicesIcon size={18} className="mt-0.5 shrink-0 text-accent-text" />
                <span>
                  <span className="block font-medium">{t.drive.thisDevice(deviceName)}</span>
                  <span className="block text-xs text-fg-2">{t.drive.thisDeviceBody}</span>
                </span>
              </p>
            )}

            {/* Backups: full copies to restore from. */}
            <div className={block}>
              <h4 className={heading}>
                <ArchiveIcon size={16} className="text-accent-text" /> {t.drive.backupsTitle}
              </h4>
              <p className="text-xs text-fg-2">{t.drive.backupsBody}</p>
              <p className="text-sm">{d.lastBackup ? t.drive.lastBackup(when(d.lastBackup)) : t.drive.never}</p>
              <label className="flex cursor-pointer items-start justify-between gap-3">
                <span>
                  <span className="block text-sm font-medium">{t.drive.auto}</span>
                  <span className="block text-xs text-fg-2">{t.drive.autoBody}</span>
                </span>
                {toggle(d.auto, d.setAuto)}
              </label>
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
            </div>

            {sync.available && (
              <>
                {/* Sync: the same playlists and favorites everywhere. */}
                <div className={block}>
                  <h4 className={heading}>
                    <ArrowsClockwiseIcon size={16} className="text-accent-text" /> {t.sync.sectionTitle}
                  </h4>
                  <label className="flex cursor-pointer items-start justify-between gap-3">
                    <span>
                      <span className="block text-sm font-medium">{t.sync.playlists}</span>
                      <span className="block text-xs text-fg-2">{t.sync.playlistsBody}</span>
                    </span>
                    {toggle(sync.playlists, sync.setPlaylists)}
                  </label>
                  {sync.playlists && (
                    <>
                      <p className="text-xs text-fg-2">{t.sync.when}</p>
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-sm">
                          {sync.syncing
                            ? `${t.sync.syncing}…`
                            : sync.lastSync
                              ? t.sync.last(when(new Date(sync.lastSync).toISOString()))
                              : t.sync.never}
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
                    </>
                  )}
                </div>

                {/* Continue listening on another device. */}
                <div className={block}>
                  <label className="flex cursor-pointer items-start justify-between gap-3">
                    <span>
                      <span className={heading}>
                        <PlayCircleIcon size={16} className="text-accent-text" /> {t.sync.handoff}
                      </span>
                      <span className="mt-1 block text-xs text-fg-2">{t.sync.handoffBody}</span>
                    </span>
                    {toggle(sync.handoff, sync.setHandoff)}
                  </label>
                </div>
              </>
            )}

            <div className={block}>
              <button type="button" disabled={busy} onClick={() => void d.disconnect()} className={cn(button, "self-start text-fg-2")}>
                {t.drive.disconnect}
              </button>
              <p className="text-xs text-fg-2">{t.drive.disconnectBody}</p>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
