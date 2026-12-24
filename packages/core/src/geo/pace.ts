/** The rider's walking pace: a Settings choice, saved on the device. */
export type WalkingPace = "normal" | "slower";

/** Slower multiplies walking times by this and changes nothing else. */
export const SLOWER_PACE_FACTOR = 1.6;

export function isWalkingPace(value: unknown): value is WalkingPace {
  return value === "normal" || value === "slower";
}

/**
 * A walking time at the rider's pace, so a change of pace makes no new request. Not rounded: the caller rounds once,
 * after scaling.
 */
export function walkingSeconds(seconds: number, pace: WalkingPace): number {
  return pace === "slower" ? seconds * SLOWER_PACE_FACTOR : seconds;
}
