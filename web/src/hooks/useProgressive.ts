import { useEffect, useState } from "react";

/** Height of a track row (44px cover + 6px padding above and below). */
export const ROW_HEIGHT = 56;

const idle = (fn: () => void): (() => void) => {
  const w = globalThis as {
    requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  if (w.requestIdleCallback && w.cancelIdleCallback) {
    const id = w.requestIdleCallback(fn, { timeout: 120 });
    return () => w.cancelIdleCallback!(id);
  }
  const id = setTimeout(fn, 16);
  return () => clearTimeout(id);
};

/**
 * How many items of a long list to render right now. The first screenful appears at once and the rest follows in
 * small batches between frames, so opening a 200-song playlist never freezes the phone while it builds every row.
 * Pair it with a spacer of the missing rows' height (see `pendingHeight`), so the page has its full length from the
 * start: the scrollbar is right and Back can return deep into the list.
 */
export function useProgressive(total: number, first = 16, step = 24, resetKey?: unknown): number {
  const [shown, setShown] = useState(() => Math.min(total, first));
  // A different list in the same place (a new search in the playlist): start again from the first screenful.
  const [key, setKey] = useState(resetKey);
  if (key !== resetKey) {
    setKey(resetKey);
    setShown(Math.min(total, first));
  }
  useEffect(() => {
    if (shown >= total) return;
    return idle(() => setShown((s) => Math.min(total, s + step)));
  }, [shown, total, step]);
  return Math.min(shown, total);
}

export const pendingHeight = (total: number, shown: number, rowHeight = ROW_HEIGHT) => Math.max(0, total - shown) * rowHeight;
