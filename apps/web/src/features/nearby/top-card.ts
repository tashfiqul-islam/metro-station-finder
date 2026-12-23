/**
 * The floating top card's CSS height in the phone's map layout (`--top-h` in shell.css): the rest card, and the taller
 * directions card while the shell is marked `data-top="directions"`. In rem, so it grows with the text size.
 */
export const TOP_CARD_REM = { rest: 7.75, directions: 10.25 } as const;

/** Where the card is measured: the shell's layout and kind, and whether the viewport is a phone's. */
export interface TopCardPlace {
  readonly phone: boolean;
  readonly mapLayout: boolean;
  readonly directions: boolean;
  /** The root font size in px. */
  readonly rootPx: number;
}

/**
 * The `--top-h` value the shell needs for a card of this height (planning#355): the card's own height in px when it
 * has grown past its CSS height, else "" (nothing written). Only the phone's map layout reads `--top-h`, so anywhere
 * else nothing is ever written.
 */
export function topHeight(height: number, place: TopCardPlace): string {
  if (!place.phone || !place.mapLayout) return "";
  const rem = place.directions ? TOP_CARD_REM.directions : TOP_CARD_REM.rest;
  return height > rem * place.rootPx ? `${height}px` : "";
}
