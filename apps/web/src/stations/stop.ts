/** A station's place on the line, "Stop {n} of {total}" (English only; fixed text). Shared by the pickers and the palette. */
export const stopText = (position: number, total: number): string => `Stop ${position} of ${total}`;
