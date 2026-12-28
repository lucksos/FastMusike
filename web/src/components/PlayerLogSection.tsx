import { ListMagnifyingGlassIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { useT } from "../i18n";
import { nativeLog } from "../lib/api";
import { clearPlayerLog, playerLog } from "../lib/playerLog";
import { toast } from "../stores/ui";

/** "27/12 14:03:22.120 [...]" → a key that sorts by month, day and time. */
const sortKey = (line: string) => `${line.slice(3, 5)}${line.slice(0, 2)}${line.slice(6, 18)}`;

/**
 * Settings > Playback log (Android): the app's log and the native player's, side by side in time, to see where the
 * music stopped when it stops on its own.
 */
export function PlayerLogSection() {
  const t = useT();
  const [lines, setLines] = useState<string[] | null>(null);
  if (!nativeLog) return null;

  const load = async () => {
    const all = [...playerLog(), ...(await nativeLog!())];
    all.sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : sortKey(a) > sortKey(b) ? 1 : 0));
    setLines(all.slice(-800));
  };

  const copy = async () => {
    const text = (lines ?? []).join("\n");
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Older WebViews: the classic way.
      const area = document.createElement("textarea");
      area.value = text;
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    toast(t.playerLog.copied);
  };

  const button = "h-9 rounded-full px-4 text-[13px] font-medium text-fg ring-1 ring-line transition-colors hover:bg-surface-3";

  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex items-center gap-1.5 text-xs font-medium text-fg-3">
        <ListMagnifyingGlassIcon size={14} /> {t.playerLog.title}
      </h3>
      <div className="flex flex-col gap-3 rounded-[16px] bg-surface-1 p-4 ring-1 ring-line">
        <p className="text-sm text-fg-2">{t.playerLog.body}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => void load()} className={button}>
            {t.playerLog.show}
          </button>
          {lines && lines.length > 0 && (
            <>
              <button type="button" onClick={() => void copy()} className={button}>
                {t.playerLog.copy}
              </button>
              <button
                type="button"
                onClick={() => {
                  clearPlayerLog();
                  setLines([]);
                }}
                className={button}
              >
                {t.playerLog.clear}
              </button>
            </>
          )}
        </div>
        {lines && (
          <pre className="max-h-72 overflow-auto rounded-[10px] bg-surface-2 p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-fg-2">
            {lines.length ? lines.join("\n") : t.playerLog.empty}
          </pre>
        )}
      </div>
    </section>
  );
}
