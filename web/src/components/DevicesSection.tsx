import {
  AndroidLogoIcon,
  AppleLogoIcon,
  ArrowsClockwiseIcon,
  CheckCircleIcon,
  DesktopIcon,
  DevicesIcon,
  GameControllerIcon,
  PlayCircleIcon,
  PlusIcon,
  SignOutIcon,
  TrashIcon,
  WarningIcon,
} from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { useT } from "../i18n";
import { syncBridge } from "../lib/api";
import { cn } from "../lib/format";
import type { Track } from "../lib/types";
import { useControl } from "../stores/control";
import { useSync } from "../stores/sync";
import { useUi } from "../stores/ui";

/**
 * Settings > Devices and sync (FastMusike apps): the library of devices on Firebase. Not in one yet: create it here,
 * or join with a code shown by a device already in it. In one: the devices, "Add a device" (a code plus accept or
 * refuse), sync and "continue where you left off", leaving. Every part says what it does.
 */
export function DevicesSection() {
  const t = useT();
  const s = useSync();
  const allowed = useControl((c) => c.allowed);
  const setAllowed = useControl((c) => c.setAllowed);
  const [deviceName, setDeviceName] = useState("");
  const [code, setCode] = useState("");
  const [confirm, setConfirm] = useState<string | null>(null); // uid to remove, or "leave"
  const [, tick] = useState(0);

  useEffect(() => {
    void syncBridge?.deviceName().then(setDeviceName).catch(() => {});
  }, []);
  // The device list (and what each one plays) stays live while this screen is open.
  useEffect(() => (s.status === "ready" ? s.watchDevices() : undefined), [s.status, s.lib]); // eslint-disable-line react-hooks/exhaustive-deps
  // The code's countdown.
  useEffect(() => {
    if (!s.invite) return;
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [s.invite]);

  if (!s.available) return null;

  const button = "h-9 rounded-full px-4 text-[13px] font-medium ring-1 ring-line transition-colors disabled:opacity-50";
  const primary = "h-10 rounded-full bg-accent px-5 text-[13px] font-semibold text-accent-ink disabled:opacity-60";
  const block = "flex flex-col gap-3 border-t border-line pt-4";
  const heading = "flex items-center gap-1.5 text-sm font-semibold";
  const toggle = (checked: boolean, onChange: (v: boolean) => void) => (
    <input
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="mt-0.5 size-5 shrink-0 accent-[var(--accent)]"
    />
  );
  const ago = (ms: number) => {
    const rtf = new Intl.RelativeTimeFormat(t.locale, { numeric: "auto" });
    const minutes = Math.round((ms - Date.now()) / 60_000);
    if (Math.abs(minutes) < 60) return rtf.format(minutes, "minute");
    const hours = Math.round(minutes / 60);
    if (Math.abs(hours) < 24) return rtf.format(hours, "hour");
    return rtf.format(Math.round(hours / 24), "day");
  };
  const when = (ms: number) => {
    const date = new Date(ms);
    return `${date.toLocaleDateString(t.locale)} ${date.toLocaleTimeString(t.locale, { hour: "2-digit", minute: "2-digit" })}`;
  };
  const platformIcon = (platform: string) =>
    platform === "android" ? <AndroidLogoIcon size={18} /> : platform === "ios" ? <AppleLogoIcon size={18} /> : <DesktopIcon size={18} />;

  const joinMessage = s.joining && {
    asking: `${t.devices.asking}…`,
    waiting: `${t.devices.waiting}…`,
    notFound: t.devices.notFound,
    expired: t.devices.expired,
    refused: t.devices.refused,
    failed: t.devices.failed,
  }[s.joining.state];
  const joinDone = s.joining && !["asking", "waiting"].includes(s.joining.state);

  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex items-center gap-1.5 text-xs font-medium text-fg-3">
        <DevicesIcon size={14} /> {t.devices.title}
      </h3>
      <div className="flex flex-col gap-4 rounded-[16px] bg-surface-1 p-4 ring-1 ring-line">
        {s.status === "starting" && !s.joining ? (
          <p className="text-sm text-fg-2">{t.devices.starting}…</p>
        ) : s.status !== "ready" ? (
          <>
            <p className="text-sm text-fg-2">{t.devices.intro}</p>
            {s.status === "removed" && (
              <p className="flex items-start gap-2 rounded-[12px] bg-surface-2 px-3 py-2 text-xs">
                <WarningIcon size={16} className="mt-0.5 shrink-0 text-accent-text" /> {t.devices.removedBody}
              </p>
            )}

            {!s.joining && (
              <div className={block}>
                <h4 className={heading}>{t.devices.createTitle}</h4>
                <p className="text-xs text-fg-2">{t.devices.createBody}</p>
                <button type="button" onClick={() => void s.createLibrary()} className={cn(primary, "self-start")}>
                  {t.devices.create}
                </button>
              </div>
            )}

            <div className={block}>
              <h4 className={heading}>{t.devices.joinTitle}</h4>
              {!s.joining || joinDone ? (
                <>
                  <p className="text-xs text-fg-2">{t.devices.joinBody}</p>
                  <form
                    className="flex gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void s.join(code);
                    }}
                  >
                    <input
                      value={code}
                      onChange={(e) => setCode(e.target.value.toUpperCase())}
                      placeholder={t.devices.codePlaceholder}
                      autoCapitalize="characters"
                      autoComplete="off"
                      spellCheck={false}
                      maxLength={9}
                      className="h-10 min-w-0 flex-1 rounded-full bg-surface-2 px-4 font-mono text-[15px] tracking-[0.2em] ring-1 ring-line outline-none placeholder:font-sans placeholder:text-[13px] placeholder:tracking-normal focus:ring-accent"
                    />
                    <button type="submit" disabled={code.replace(/[^0-9a-z]/gi, "").length !== 6} className={primary}>
                      {t.devices.join}
                    </button>
                  </form>
                  {joinDone && <p className="text-xs text-fg">{joinMessage}</p>}
                </>
              ) : (
                <>
                  <p className="text-sm font-medium">{joinMessage}</p>
                  {s.joining.state === "waiting" && <p className="text-xs text-fg-2">{t.devices.waitingBody}</p>}
                  <button type="button" onClick={s.cancelJoin} className={cn(button, "self-start text-fg-2")}>
                    {t.common.cancel}
                  </button>
                </>
              )}
            </div>
          </>
        ) : (
          <>
            {deviceName && (
              <p className="flex items-start gap-2 rounded-[12px] bg-surface-2 px-3 py-2 text-sm">
                <DevicesIcon size={18} className="mt-0.5 shrink-0 text-accent-text" />
                <span>
                  <span className="block font-medium">{t.devices.thisDevice(deviceName)}</span>
                  <span className="block text-xs text-fg-2">{t.devices.thisDeviceBody}</span>
                </span>
              </p>
            )}

            {s.limited && (
              <p className="flex items-start gap-2 rounded-[12px] bg-surface-2 px-3 py-2 text-xs">
                <WarningIcon size={16} className="mt-0.5 shrink-0 text-accent-text" />
                <span>
                  <span className="block font-medium">{t.devices.limited}</span>
                  <span className="block text-fg-2">{t.devices.limitedBody}</span>
                </span>
              </p>
            )}

            {/* The devices in the library. */}
            <div className="flex flex-col gap-2">
              <h4 className={heading}>{t.devices.listTitle}</h4>
              <p className="text-xs text-fg-2">{t.devices.listBody}</p>
              <ul className="flex flex-col gap-1">
                {s.members.map((m) => {
                  const d = s.devices.find((x) => x.uid === m.uid);
                  const song = d?.now ? (d.now.queue?.[d.now.index] as Track | undefined) : undefined;
                  const mine = m.uid === s.me;
                  return (
                    <li key={m.uid} className="flex items-center gap-3 rounded-[12px] bg-surface-2 px-3 py-2">
                      <span className="text-fg-2">{platformIcon(d?.platform ?? m.platform)}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">
                          {d?.name || m.name}
                          {mine && <span className="ml-1.5 text-xs font-normal text-accent-text">· {t.devices.you}</span>}
                        </span>
                        <span className="block truncate text-xs text-fg-2">
                          {song
                            ? (d!.now!.playing ? t.devices.playing : t.devices.paused)(`${song.title} · ${song.artist}`)
                            : d?.seen
                              ? t.devices.seen(ago(d.seen))
                              : t.devices.platforms[m.platform] ?? m.platform}
                        </span>
                      </span>
                      {!mine &&
                        (confirm === m.uid ? (
                          <span className="flex shrink-0 gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setConfirm(null);
                                void s.removeDevice(m.uid);
                              }}
                              className={cn(button, "h-8 bg-surface-3 px-3 text-fg")}
                            >
                              {t.devices.remove}
                            </button>
                            <button type="button" onClick={() => setConfirm(null)} className={cn(button, "h-8 px-3 text-fg-2")}>
                              {t.common.cancel}
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirm(m.uid)}
                            aria-label={t.devices.remove}
                            className="grid size-8 shrink-0 place-items-center rounded-full text-fg-3 hover:bg-surface-3"
                          >
                            <TrashIcon size={16} />
                          </button>
                        ))}
                    </li>
                  );
                })}
              </ul>
              {confirm && confirm !== "leave" && (
                <p className="text-xs text-fg-2">{t.devices.removeConfirm(s.members.find((m) => m.uid === confirm)?.name ?? "")}</p>
              )}
            </div>

            {/* Add a device: a code, then accept or refuse here. */}
            <div className={block}>
              {!s.invite ? (
                <>
                  <button type="button" onClick={() => void s.startInvite()} className={cn(primary, "flex items-center gap-1.5 self-start")}>
                    <PlusIcon size={16} weight="bold" /> {t.devices.add}
                  </button>
                  <p className="text-xs text-fg-2">{t.devices.addBody}</p>
                </>
              ) : (
                <>
                  <h4 className={heading}>{t.devices.codeTitle}</h4>
                  <p className="text-center font-mono text-3xl font-semibold tracking-[0.3em] tabular-nums">
                    {s.invite.code.slice(0, 3)} {s.invite.code.slice(3)}
                  </p>
                  <p className="text-center text-xs text-fg-2">
                    {t.devices.validFor(
                      (() => {
                        const left = Math.max(0, Math.round((s.invite.exp - Date.now()) / 1000));
                        return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
                      })(),
                    )}
                  </p>
                  <p className="text-xs text-fg-2">{t.devices.codeBody}</p>
                  {s.invite.joiners.map((j) =>
                    s.invite!.accepted.includes(j.uid) ? (
                      <p key={j.uid} className="flex items-center gap-2 rounded-[12px] bg-surface-2 px-3 py-2 text-sm">
                        <CheckCircleIcon size={18} className="shrink-0 text-accent-text" /> {t.devices.entered(j.name)}
                      </p>
                    ) : s.invite!.refused.includes(j.uid) ? null : (
                      <div key={j.uid} className="flex flex-wrap items-center gap-2 rounded-[12px] bg-surface-2 px-3 py-2">
                        <span className="text-fg-2">{platformIcon(j.platform)}</span>
                        <span className="min-w-0 flex-1 text-sm font-medium">{t.devices.wants(j.name)}</span>
                        <button type="button" onClick={() => void s.acceptJoiner(j.uid)} className={cn(button, "bg-accent text-accent-ink ring-0")}>
                          {t.devices.accept}
                        </button>
                        <button type="button" onClick={() => void s.refuseJoiner(j.uid)} className={cn(button, "text-fg-2")}>
                          {t.devices.refuse}
                        </button>
                      </div>
                    ),
                  )}
                  <button type="button" onClick={s.closeInvite} className={cn(button, "self-start text-fg-2")}>
                    {t.devices.closeCode}
                  </button>
                </>
              )}
            </div>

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
                {toggle(s.playlists, s.setPlaylists)}
              </label>
              {s.playlists && (
                <>
                  <p className="text-xs text-fg-2">{t.sync.when}</p>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm">
                      {s.syncing ? `${t.sync.syncing}…` : s.lastSync ? t.sync.last(when(s.lastSync)) : t.sync.never}
                    </span>
                    <button type="button" disabled={s.syncing} onClick={() => void s.syncNow(true)} className={cn(button, "shrink-0 text-fg")}>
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
                {toggle(s.handoff, s.setHandoff)}
              </label>
            </div>

            {/* Remote control: both directions. */}
            <div className={block}>
              <h4 className={heading}>
                <GameControllerIcon size={16} className="text-accent-text" /> {t.control.sectionTitle}
              </h4>
              <p className="text-xs text-fg-2">{t.control.sectionBody}</p>
              {s.members.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    useUi.getState().setSettingsOpen(false);
                    useControl.getState().setOpen(true);
                  }}
                  className={cn(button, "self-start text-fg")}
                >
                  {t.control.title}
                </button>
              )}
              <label className="flex cursor-pointer items-start justify-between gap-3">
                <span>
                  <span className="block text-sm font-medium">{t.control.allow}</span>
                  <span className="block text-xs text-fg-2">{t.control.allowBody}</span>
                </span>
                {toggle(allowed, setAllowed)}
              </label>
            </div>

            {/* Leave. */}
            <div className={block}>
              {confirm === "leave" ? (
                <>
                  <p className="text-sm">{t.devices.leaveConfirm}</p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirm(null);
                        void s.leave();
                      }}
                      className={cn(button, "bg-surface-3 text-fg")}
                    >
                      {t.devices.leave}
                    </button>
                    <button type="button" onClick={() => setConfirm(null)} className={cn(button, "text-fg-2")}>
                      {t.common.cancel}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <button type="button" onClick={() => setConfirm("leave")} className={cn(button, "flex items-center gap-1.5 self-start text-fg-2")}>
                    <SignOutIcon size={16} /> {t.devices.leave}
                  </button>
                  <p className="text-xs text-fg-2">{t.devices.leaveBody}</p>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
