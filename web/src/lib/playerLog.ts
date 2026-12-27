/**
 * A short log of what the player did, kept on the device (Settings > Playback log). Together with the native player's
 * own log (Android), it shows where playback stopped: for instance, songs ending with the screen off while the app
 * was asleep, and when the app woke up and answered. Nothing leaves the device unless the person copies it.
 */
const KEY = "musike:player-log";
const MAX = 300;

let lines: string[] = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(saved) ? (saved as string[]).slice(-MAX) : [];
  } catch {
    return [];
  }
})();
let saveTimer: ReturnType<typeof setTimeout> | undefined;

function stamp(d = new Date()): string {
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

export function logPlayer(text: string) {
  lines.push(`${stamp()} [app] ${text}`);
  if (lines.length > MAX) lines = lines.slice(-MAX);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(lines));
    } catch {
      /* full: keep it in memory */
    }
  }, 2000);
}

export function playerLog(): string[] {
  return lines.slice();
}

export function clearPlayerLog() {
  lines = [];
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* nothing to clear */
  }
}

// When the app goes to the background and comes back: the gaps in between are when it was asleep.
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => logPlayer(document.visibilityState === "visible" ? "app aberto" : "app em segundo plano"));
}
