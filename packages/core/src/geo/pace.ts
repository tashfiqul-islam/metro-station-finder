/** The rider's walking pace (planning#193): a Settings choice, saved on the device. */
export type WalkingPace = "normal" | "slower";

/** handoff.md, Product decisions: "Slower multiplies walking times by 1.6 and changes nothing else". */
export const SLOWER_PACE_FACTOR = 1.6;

export function isWalkingPace(value: unknown): value is WalkingPace {
  return value === "normal" || value === "slower";
}

/**
 * A walking time at the rider's pace, applied on the client to the provider's answer, so a change of pace makes
 * no new request. Not rounded: the caller rounds once, after scaling, as it does for any shown time.
 */
export function walkingSeconds(seconds: number, pace: WalkingPace): number {
  return pace === "slower" ? seconds * SLOWER_PACE_FACTOR : seconds;
}
