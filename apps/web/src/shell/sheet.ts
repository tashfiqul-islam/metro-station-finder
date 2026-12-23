/**
 * The screen-to-sheet contract (planning#352, planning#355, ADR-0042): a screen spreads `SHEET_KEY` (`sheet-key.ts`,
 * out of the entry) on the one element a peeking sheet scrolls to its top edge (its current result or notice); the
 * shell finds it with `SHEET_KEY_SELECTOR`. In the map layout, focus inside it keeps the peek.
 */
export const SHEET_KEY_SELECTOR = "[data-sheet-key]";

/** Bottom-sheet snap points (handoff `interactions.md`). Below 768 px the panel is a sheet; above, a sidebar. */
const SNAPS = ["peek", "half", "full"] as const;
export type Snap = (typeof SNAPS)[number];

/**
 * CSS values: `--sheet-peek` 262px, `--sheet-half` 58dvh, and full = 100dvh - `--sheet-top` (64px) -
 * `--sheet-reserve` - safe-area-bottom. The reserve is the tab bar and its gap (84px) when a section nav is
 * drawn and the 8px side gap when it is not, so the full-height inset is 148px with a nav and 72px without.
 */
const PEEK_PX = 262;
const HALF_RATIO = 0.58;
const FULL_INSET_WITH_NAV_PX = 64 + 84;
const FULL_INSET_PLAIN_PX = 64 + 8;
/** Movement beyond this (px) turns a press on the grip into a drag; less is a tap. */
export const DRAG_THRESHOLD_PX = 4;

/**
 * Pixel heights of the three snaps for a viewport height. During a drag only: the safe-area inset is not
 * known here, so `full` can be up to the inset (about 34 px on an iPhone) too tall until release, when the
 * CSS `data-snap` value takes over exactly.
 */
export function snapHeights(
  viewportHeight: number,
  hasNav = true,
  cardBottom = 0,
): Record<Snap, number> {
  const inset = hasNav ? FULL_INSET_WITH_NAV_PX : FULL_INSET_PLAIN_PX;
  return {
    peek: PEEK_PX,
    // planning#355: under a floating card (its bottom edge, the map layout) half is capped as `--sheet-half` is in
    // shell.css, leaving the map controls their room (the 84 px reserve and 158 px).
    half: Math.max(
      PEEK_PX,
      Math.min(
        Math.round(viewportHeight * HALF_RATIO),
        cardBottom > 0 ? viewportHeight - cardBottom - 242 : viewportHeight,
      ),
    ),
    full: Math.max(PEEK_PX, viewportHeight - inset),
  };
}

/** A drag stays between peek and full: the sheet is never dragged below its smallest snap (handoff rev 10). */
export function clampHeight(height: number, viewportHeight: number, hasNav = true): number {
  return Math.min(Math.max(height, PEEK_PX), snapHeights(viewportHeight, hasNav).full);
}

/** The snap whose height is closest to `height`. */
export function nearestSnap(
  height: number,
  viewportHeight: number,
  hasNav = true,
  cardBottom = 0,
): Snap {
  const heights = snapHeights(viewportHeight, hasNav, cardBottom);
  let best: Snap = "peek";
  for (const snap of SNAPS) {
    if (Math.abs(heights[snap] - height) < Math.abs(heights[best] - height)) best = snap;
  }
  return best;
}

const CYCLE: Record<Snap, Snap> = { peek: "half", half: "full", full: "peek" };
const LARGER: Record<Snap, Snap> = { peek: "half", half: "full", full: "full" };
const SMALLER: Record<Snap, Snap> = { peek: "peek", half: "peek", full: "half" };

/** Tap on the grip: peek, half, full, then back to peek. */
export const cycleSnap = (snap: Snap): Snap => CYCLE[snap];
export const largerSnap = (snap: Snap): Snap => LARGER[snap];
export const smallerSnap = (snap: Snap): Snap => SMALLER[snap];

/** ArrowUp makes the sheet larger, ArrowDown smaller; any other key changes nothing (null). */
export function keySnap(key: string, snap: Snap): Snap | null {
  if (key === "ArrowUp") return largerSnap(snap);
  if (key === "ArrowDown") return smallerSnap(snap);
  return null;
}
