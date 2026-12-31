import { BatteryChargingIcon, CheckCircleIcon, ConfettiIcon, CopyIcon, QrCodeIcon, StopCircleIcon } from "@phosphor-icons/react";
import qrcode from "qrcode-generator";
import { useEffect, useMemo, useState } from "react";
import { useT } from "../i18n";
import { background, syncBridge } from "../lib/api";
import { cn } from "../lib/format";
import { partyLink } from "../lib/partyLink";
import { canParty, useParty } from "../stores/party";
import { toast } from "../stores/ui";
import { Modal } from "./Modal";

/** Dark on white with the usual quiet border, whatever the app's theme: some cameras don't read inverted codes. */
function QrCode({ text, label }: { text: string; label: string }) {
  const { size, path } = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    let d = "";
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
    return { size: n + 8, path: d };
  }, [text]);
  return (
    <svg viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" role="img" aria-label={label} className="mx-auto w-full max-w-[260px] rounded-[16px]">
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}

/** At the top of the queue: starts party mode, or says that it's on. */
export function PartyRow({ className }: { className?: string }) {
  const t = useT();
  const guests = useParty((s) => (s.party ? Object.keys(s.party.guests).length : null));
  const setOpen = useParty((s) => s.setOpen);
  if (!canParty) return null;
  const on = guests !== null;
  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left ring-1",
          on ? "bg-accent-soft text-accent-text ring-accent/40" : "bg-surface-1 ring-line hover:bg-surface-3",
        )}
      >
        <ConfettiIcon size={20} weight={on ? "fill" : "regular"} className="shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{t.party.title}</span>
          <span className={cn("block truncate text-xs", !on && "text-fg-2")}>{on ? t.party.rowOn(guests) : t.party.rowOff}</span>
        </span>
        <QrCodeIcon size={20} className="shrink-0" />
      </button>
    </div>
  );
}

const primary = "flex h-11 w-full items-center justify-center gap-2 rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink disabled:opacity-60";
const quiet = "flex h-10 items-center justify-center gap-2 rounded-full px-4 text-[13px] font-medium ring-1 ring-line hover:bg-surface-3";

export function PartySection() {
  const t = useT();
  const on = useParty((s) => s.party !== null);
  const setOpen = useParty((s) => s.setOpen);
  if (!canParty) return null;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex items-center gap-1.5 text-xs font-medium text-fg-3">
        <ConfettiIcon size={14} /> {t.party.title}
      </h3>
      <div className="flex flex-col gap-3 rounded-[16px] bg-surface-1 p-4 ring-1 ring-line">
        <p className="text-sm text-fg-2">{t.party.body}</p>
        <button type="button" onClick={() => setOpen(true)} className={primary}>
          <QrCodeIcon size={18} /> {on ? t.party.open : t.party.start}
        </button>
      </div>
    </section>
  );
}

/** With the screen off (Android): the battery permission, and where phone makers hide theirs. */
function Battery() {
  const t = useT();
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => {
    if (!background) return;
    const check = () => void background?.unrestricted().then(setOk).catch(() => {});
    check();
    // Back from Android's question. It can be a window over the app, which doesn't hide the page: focus tells.
    document.addEventListener("visibilitychange", check);
    addEventListener("focus", check);
    return () => {
      document.removeEventListener("visibilitychange", check);
      removeEventListener("focus", check);
    };
  }, []);
  if (!background) return <p className="text-xs text-fg-2">{syncBridge?.platform === "ios" ? t.party.keepOpen : t.party.keepRunning}</p>;
  if (ok === null) return null;
  return (
    <div className="flex flex-col gap-2 rounded-[14px] bg-surface-2 p-3">
      <p className="flex items-center gap-2 text-sm font-medium">
        {ok ? <CheckCircleIcon size={18} weight="fill" className="shrink-0 text-accent-text" /> : <BatteryChargingIcon size={18} className="shrink-0" />}
        {t.party.battery}
      </p>
      <p className="text-xs text-fg-2">{ok ? t.party.batteryOk : t.party.batteryBody}</p>
      {!ok && (
        <button type="button" onClick={() => void background?.askUnrestricted().catch(() => {})} className={cn(primary, "h-10")}>
          {t.party.batteryAllow}
        </button>
      )}
      <p className="text-xs text-fg-2">{t.party.batteryMaker}</p>
      <button type="button" onClick={() => void background?.openSettings().catch(() => {})} className={cn(quiet, "self-start")}>
        {t.party.batterySettings}
      </button>
    </div>
  );
}

export function PartyDialog() {
  const t = useT();
  const open = useParty((s) => s.open);
  const setOpen = useParty((s) => s.setOpen);
  return (
    <Modal open={open} onClose={() => setOpen(false)} title={t.party.title}>
      <div className="scroll-area -mr-2 flex max-h-[75dvh] flex-col gap-4 overflow-y-auto pr-2">
        <Body />
      </div>
    </Modal>
  );
}

function Body() {
  const t = useT();
  const { party, starting, start, setMode, end } = useParty();
  if (!party) {
    return (
      <>
        <p className="text-sm text-fg-2">{t.party.body}</p>
        <p className="text-sm text-fg-2">{t.party.order}</p>
        <Battery />
        <button type="button" onClick={() => void start()} disabled={starting} className={primary}>
          <QrCodeIcon size={18} /> {starting ? `${t.party.starting}…` : t.party.start}
        </button>
      </>
    );
  }
  const link = partyLink(party.id);
  const names = Object.values(party.guests);
  return (
    <>
      <QrCode text={link} label={t.party.scan} />
      <p className="text-center text-sm text-fg-2">{t.party.scan}</p>
      <button
        type="button"
        onClick={() => void navigator.clipboard.writeText(link).then(() => toast(t.party.copied)).catch(() => {})}
        className={cn(quiet, "self-center")}
      >
        <CopyIcon size={16} /> {t.party.copy}
      </button>

      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium">{t.party.permission}</p>
        <div role="radiogroup" aria-label={t.party.permission} className="grid grid-cols-2 gap-1 rounded-full bg-surface-2 p-1">
          {(["add", "full"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={party.mode === mode}
              onClick={() => setMode(mode)}
              className={cn("h-9 rounded-full text-[13px] font-medium", party.mode === mode ? "bg-surface-4 text-fg" : "text-fg-2")}
            >
              {t.party[mode]}
            </button>
          ))}
        </div>
        <p className="text-xs text-fg-2">{party.mode === "full" ? t.party.fullBody : t.party.addBody}</p>
        <p className="text-xs text-fg-2">{t.party.order}</p>
      </div>

      <div>
        <p className="text-sm font-medium">
          {t.party.guests} {names.length > 0 && <span className="font-mono text-xs text-fg-3">{names.length}</span>}
        </p>
        <p className="text-xs text-fg-2">{names.length ? names.join(", ") : t.party.nobody}</p>
      </div>

      <Battery />

      <div className="flex flex-col gap-2">
        <button type="button" onClick={() => void end()} className={cn(quiet, "h-11 text-danger")}>
          <StopCircleIcon size={18} /> {t.party.end}
        </button>
        <p className="text-xs text-fg-2">
          {t.party.endBody} {t.party.until(new Date(party.exp).toLocaleTimeString(t.locale, { hour: "2-digit", minute: "2-digit" }))}
        </p>
      </div>
    </>
  );
}
