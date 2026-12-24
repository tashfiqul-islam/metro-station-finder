/**
 * The floating top card's CSS height in the phone's map layout (`--top-h` in shell.css): the rest card, and the lower
 * directions card while the shell is marked `data-top="directions"`. The rest card is in rem, so it grows with the text
 * size; the directions card is two 44 px rows, which hold their text well past the usual size (planning#372).
 */
export const REST_CARD_REM = 7.75;
export const DIRECTIONS_CARD_PX = 102;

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
  const expected = place.directions ? DIRECTIONS_CARD_PX : REST_CARD_REM * place.rootPx;
  return height > expected ? `${height}px` : "";
}
