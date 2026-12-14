import type { Station } from "@metro/core";

/** Which end of the trip a scrubber handle sets. */
export type ScrubEnd = "from" | "to";

/**
 * The fraction (0 to 1) of the track under a pointer at `x`, clamped to the track, so a drag never leaves the
 * line. A track with no width (not laid out) reads as its start.
 */
export function trackFraction(x: number, left: number, width: number): number {
  if (width <= 0) return 0;
  return Math.min(1, Math.max(0, (x - left) / width));
}

/** The nearest stop (0-based) to a track fraction on a line of `count` stops: the snap. */
export function stopAt(fraction: number, count: number): number {
  return Math.round(fraction * (count - 1));
}

/**
 * The handle a pointer grabs: the one nearer to `position` (a stop, fractional). A tie goes to From, so two
 * handles on one stop are still reachable: From moves off first.
 */
export function nearerEnd(position: number, from: number, to: number): ScrubEnd {
  return Math.abs(position - from) <= Math.abs(position - to) ? "from" : "to";
}

/**
 * The stop a slider key moves a handle to (WAI-ARIA slider pattern): Right and Up one stop on, Left and Down one
 * stop back, Home and End to the termini. Any other key is not the slider's (`null`).
 */
export function keyStop(key: string, stop: number, count: number): number | null {
  switch (key) {
    case "ArrowRight":
    case "ArrowUp":
      return Math.min(count - 1, stop + 1);
    case "ArrowLeft":
    case "ArrowDown":
      return Math.max(0, stop - 1);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

/** The station at a stop. A stop off the line is a bug in the caller, so it throws rather than guess. */
export function stationAt(stations: readonly Station[], stop: number): Station {
  const station = stations[stop];
  if (station === undefined) throw new RangeError("No station at that stop");
  return station;
}
