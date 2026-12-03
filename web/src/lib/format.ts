export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

// Words (plurals, greetings, totals) live in the language files under src/i18n.

export const cn = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

export function shuffled<T>(items: T[]): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * A cover sized for a card (about 150-200px on screen): the 544px covers cost a weak phone time to decode and
 * memory to keep, for no visible gain at that size. Google-hosted art is asked for at `px`; YouTube video art
 * (1280×720) gives way to the video's 320px thumbnail.
 */
export function cardArt(art: string | undefined, thumb: string | undefined, px = 320): string | undefined {
  if (art && /googleusercontent\.com|ggpht\.com/.test(art)) return art.replace(/=w\d+-h\d+[^&]*$/, `=w${px}-h${px}-l90-rj`);
  if (art && /i\.ytimg\.com\/vi\/[^/]+\/(hq720|maxresdefault|sddefault)/.test(art)) return thumb || art;
  return art || thumb;
}
