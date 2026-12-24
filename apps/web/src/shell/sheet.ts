/**
 * The screen-to-sheet contract (planning#352, planning#355, ADR-0042): a screen spreads `SHEET_KEY` (`sheet-key.ts`,
 * out of the entry) on the one element a peeking sheet scrolls to its top edge (its current result or notice); the
 * shell finds it with `SHEET_KEY_SELECTOR`. On any route, focus inside it (or inside a floating `.top-card`) keeps a peeking
 * sheet at peek; only Nearby, the map layout, marks either today.
 */
export const SHEET_KEY_SELECTOR = "[data-sheet-key]";

/** Bottom-sheet snap points (handoff `interactions.md`). Below 768 px the panel is a sheet; above, a sidebar. */
const SNAPS = ["peek", "half", "full"] as const;
export type Snap = (typeof SNAPS)[number];

/**
 * CSS values: `--sheet-peek` 262px (taller in the directions view, planning#372: the caller passes it), `--sheet-half` 58dvh, and full = 100dvh - `--sheet-top` (64px) -
 * `--sheet-reserve` - safe-area-bottom. The reserve is the tab bar and its gap (84px) when a section nav is
 * drawn and the 8px side gap when it is not, so the full-height inset is 148px with a nav and 72px without.
 */
export const PEEK_PX = 262;
const HALF_RATIO = 0.58;
/** `--sheet-top` outside the map layout. */
const SHEET_TOP_PX = 64;
/** `--sheet-reserve`: the tab bar and its gap with a section nav, the side gap (`--space-2`) without. */
export const RESERVE_WITH_NAV_PX = 84;
export const RESERVE_PLAIN_PX = 8;
const FULL_INSET_WITH_NAV_PX = SHEET_TOP_PX + RESERVE_WITH_NAV_PX;
const FULL_INSET_PLAIN_PX = SHEET_TOP_PX + RESERVE_PLAIN_PX;
/** The map layout's room for the map controls between the top card and a half sheet (the 166px of `--sheet-half`). */
const MAP_CONTROLS_ROOM_PX = 166;
/** The top card's distance below the safe area (`top: calc(env(safe-area-inset-top) + var(--space-2))`). */
const CARD_TOP_PX = 8;
/** Movement beyond this (px) turns a press on the grip into a drag; less is a tap. */
export const DRAG_THRESHOLD_PX = 4;

/**
 * Pixel heights of the three snaps for a viewport height, during a drag only; on release the CSS `data-snap` value
 * takes over. `safeBottom` is the bottom safe area, which the CSS heights leave clear too (planning#374). `fullPx` is
 * the full height where the CSS gives it: the map layout's sheet stops under the floating card (planning#375).
 */
export function snapHeights(
  viewportHeight: number,
  hasNav = true,
  cardBottom = 0,
  peek = PEEK_PX,
  safeBottom = 0,
  fullPx = viewportHeight - (hasNav ? FULL_INSET_WITH_NAV_PX : FULL_INSET_PLAIN_PX) - safeBottom,
): Record<Snap, number> {
  return {
    peek,
    // planning#355: under a floating card (its bottom edge, the map layout) half is capped as `--sheet-half` is in
    // shell.css: 100dvh - top card height - safe area top - reserve - safe area bottom - the map controls' room. The card's
    // bottom edge already holds the safe area top, its 8px offset and its height, so the offset comes back off.
    half: Math.max(
      peek,
      Math.min(
        Math.round(viewportHeight * HALF_RATIO),
        cardBottom > 0
          ? viewportHeight -
              cardBottom -
              (hasNav ? RESERVE_WITH_NAV_PX : RESERVE_PLAIN_PX) -
              safeBottom -
              MAP_CONTROLS_ROOM_PX +
              CARD_TOP_PX
          : viewportHeight,
      ),
    ),
    full: Math.max(peek, fullPx),
  };
}

/** A drag stays between peek and full: the sheet is never dragged below its smallest snap (handoff rev 10). */
export function clampHeight(
  height: number,
  viewportHeight: number,
  hasNav = true,
  peek = PEEK_PX,
  safeBottom = 0,
  fullPx?: number,
): number {
  const { full } = snapHeights(viewportHeight, hasNav, 0, peek, safeBottom, fullPx);
  return Math.min(Math.max(height, peek), full);
}

/** The snap whose height is closest to `height`. */
export function nearestSnap(
  height: number,
  viewportHeight: number,
  hasNav = true,
  cardBottom = 0,
  peek = PEEK_PX,
  safeBottom = 0,
  fullPx?: number,
): Snap {
  const heights = snapHeights(viewportHeight, hasNav, cardBottom, peek, safeBottom, fullPx);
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
