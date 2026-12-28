import {
  AndroidLogoIcon,
  AppleLogoIcon,
  ArrowLineDownIcon,
  ArrowLineUpRightIcon,
  DesktopIcon,
  DevicesIcon,
  GameControllerIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { useT } from "../i18n";
import { cn } from "../lib/format";
import type { Track } from "../lib/types";
import { usePlayer } from "../player/player";
import { useControl } from "../stores/control";
import { useSync } from "../stores/sync";
import { Volume } from "./Controls";
import { IconButton } from "./IconButton";
import { Modal } from "./Modal";

/** Whether there is another device in the library to control. */
export const useHasOtherDevices = () => useSync((s) => s.status === "ready" && s.members.length > 1);

/** Opens "Control another device". Not shown while this device is the only one in its library (or in none). */
export function DeviceButton({ size = "sm", className }: { size?: "sm" | "md" | "lg"; className?: string }) {
  const t = useT();
  const others = useHasOtherDevices();
  const active = useControl((s) => s.target !== null);
  const setOpen = useControl((s) => s.setOpen);
  if (!others && !active) return null;
  return (
    <IconButton label={t.control.title} active={active} size={size} onClick={() => setOpen(true)} className={className}>
      <DevicesIcon size={size === "lg" ? 22 : size === "md" ? 20 : 18} weight={active ? "fill" : "regular"} />
    </IconButton>
  );
}

/** "Controlling Luca's PC": on the player while its buttons act on another device. Tapping it opens the dialog. */
export function RemoteStrip({ className }: { className?: string }) {
  const t = useT();
  const target = useControl((s) => s.target);
  const release = useControl((s) => s.release);
  const setOpen = useControl((s) => s.setOpen);
  if (!target) return null;
  return (
    <div className={cn("flex h-8 items-center gap-1 rounded-[12px] bg-accent-soft pr-0.5 pl-3 text-accent-text", className)}>
      <button type="button" onClick={() => setOpen(true)} className="flex h-full min-w-0 flex-1 items-center gap-2 text-left text-xs font-semibold">
        <DevicesIcon size={16} weight="fill" className="shrink-0" />
        <span className="truncate">{t.control.controlling(target.name)}</span>
      </button>
      <button
        type="button"
        onClick={release}
        aria-label={t.control.stop}
        title={t.control.stop}
        className="grid size-8 shrink-0 place-items-center rounded-full"
      >
        <XIcon size={14} weight="bold" />
      </button>
    </div>
  );
}

/**
 * The volume on the phone's full-screen player: only while controlling another device, or when another device left
 * this app's own volume low (phones have their volume buttons, but those don't undo that).
 */
export function SheetVolume() {
  const remote = useControl((s) => s.target !== null);
  // Decided when the player opens, so the slider doesn't vanish under the finger.
  const [low] = useState(() => {
    const p = usePlayer.getState();
    return p.muted || p.volume < 0.85;
  });
  if (!remote && !low) return null;
  return <Volume wide />;
}

const platformIcon = (platform: string) =>
  platform === "android" ? <AndroidLogoIcon size={20} /> : platform === "ios" ? <AppleLogoIcon size={20} /> : <DesktopIcon size={20} />;

export function RemoteDialog() {
  const t = useT();
  const open = useControl((s) => s.open);
  const setOpen = useControl((s) => s.setOpen);
  const ready = useSync((s) => s.status === "ready");
  const lib = useSync((s) => s.lib);
  const watchDevices = useSync((s) => s.watchDevices);
  // What each device plays, live while the dialog is open.
  useEffect(() => (open && ready ? watchDevices() : undefined), [open, ready, lib, watchDevices]);
  return (
    <Modal open={open} onClose={() => setOpen(false)} title={t.control.title}>
      <Devices />
    </Modal>
  );
}

function Devices() {
  const t = useT();
  const { target, connecting, connect, release, bringHere } = useControl();
  const members = useSync((s) => s.members);
  const devices = useSync((s) => s.devices);
  const me = useSync((s) => s.me);
  const hasMusic = usePlayer((s) => s.queue.length > 0);

  const action = "flex w-full items-start gap-3 rounded-[12px] bg-surface-3 px-3 py-2.5 text-left transition-colors hover:bg-surface-4 disabled:opacity-50";
  const option = (icon: React.ReactNode, title: string, body: string, onClick: () => void) => (
    <button type="button" className={action} onClick={onClick} disabled={!!connecting}>
      <span className="mt-0.5 shrink-0 text-accent-text">{icon}</span>
      <span>
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-xs text-fg-2">{body}</span>
      </span>
    </button>
  );

  return (
    <div className="scroll-area -mr-2 flex max-h-[70dvh] flex-col gap-3 overflow-y-auto pr-2">
      {target ? (
        <div className="flex flex-col gap-2 rounded-[14px] bg-surface-2 p-3 ring-1 ring-accent/40">
          <p className="text-sm font-semibold text-accent-text">{t.control.controlling(target.name)}</p>
          <p className="text-xs text-fg-2">{t.control.controllingBody}</p>
          {hasMusic &&
            option(<ArrowLineDownIcon size={18} />, t.control.bringHere, t.control.bringHereBody(target.name), () => {
              useControl.getState().setOpen(false);
              bringHere();
            })}
          {option(<XIcon size={18} />, t.control.stop, t.control.stopBody(target.name), () => {
            useControl.getState().setOpen(false);
            release();
          })}
        </div>
      ) : (
        <p className="text-sm text-fg-2">{t.control.intro}</p>
      )}

      {members
        .filter((m) => m.uid !== me && m.uid !== target?.uid)
        .map((m) => {
          const d = devices.find((x) => x.uid === m.uid);
          const name = d?.name || m.name;
          const song = d?.now && !d.now.hidden ? (d.now.queue?.[d.now.index] as Track | undefined) : undefined;
          const off = d?.controllable === false;
          return (
            <div key={m.uid} className="flex flex-col gap-2 rounded-[14px] bg-surface-2 p-3">
              <div className="flex items-center gap-3">
                <span className="text-fg-2">{platformIcon(m.platform)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{name}</span>
                  <span className="block truncate text-xs text-fg-2">
                    {connecting?.uid === m.uid
                      ? `${t.control.connecting}…`
                      : song
                        ? (d!.now!.playing ? t.devices.playing : t.devices.paused)(`${song.title} · ${song.artist}`)
                        : (t.devices.platforms[m.platform] ?? m.platform)}
                  </span>
                </span>
              </div>
              {off ? (
                <p className="text-xs text-fg-2">{t.control.notAllowed}</p>
              ) : (
                <>
                  {option(<GameControllerIcon size={18} />, t.control.control, t.control.controlBody, () => connect({ uid: m.uid, name }))}
                  {!target &&
                    hasMusic &&
                    option(<ArrowLineUpRightIcon size={18} />, t.control.transfer, t.control.transferBody, () =>
                      connect({ uid: m.uid, name }, true),
                    )}
                </>
              )}
            </div>
          );
        })}

      <p className="text-xs text-fg-3">{t.control.needs}</p>
    </div>
  );
}
