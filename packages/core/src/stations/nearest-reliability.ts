import { parseCoordinate } from "../geo/coordinate.ts";
import type { Coordinate } from "../geo/coordinate.ts";
import { rankNearest } from "./rank-nearest.ts";
import type { Station } from "./station.ts";

/**
 * A fix with an accuracy radius up to this shows the nearest station by distance. At worst the runner-up is then
 * within 200 m of equal distance, an acceptable detour: a product judgment, so a GPS-grade fix is never called rough.
 */
export const GOOD_FIX_METERS = 100;

export type NearestReliability =
  | { readonly kind: "reliable" }
  | {
      readonly kind: "uncertain";
      /**
       * `accuracy-unknown`: the radius is missing, not a number, infinite or negative.
       * `ambiguous`: the true point could lie nearer the runner-up station.
       * `no-nearest`: the origin is invalid or there is no station to compare.
       */
      readonly reason: "accuracy-unknown" | "ambiguous" | "no-nearest";
    };

/**
 * Whether the nearest station is trustworthy for a fix with an accuracy radius in metres (the browser's
 * `coords.accuracy`, a 68 percent confidence radius, so "reliable" is not a guarantee).
 *
 * Above `GOOD_FIX_METERS`: the true point lies within `r` of the reported one, so the nearest can only change when the
 * runner-up is not farther than the nearest by more than `2r`. This is conservative: some fixes called uncertain would
 * be safe. The accuracy is judged first, then the origin and the stations.
 */
export function assessNearestReliability(
  stations: readonly Station[],
  origin: Coordinate,
  accuracyMeters?: number,
): NearestReliability {
  if (accuracyMeters === undefined || !Number.isFinite(accuracyMeters) || accuracyMeters < 0) {
    return { kind: "uncertain", reason: "accuracy-unknown" };
  }
  const checked = parseCoordinate(origin.lat, origin.lng);
  const ranked = checked.ok ? rankNearest(stations, checked.coordinate) : undefined;
  if (ranked === undefined) return { kind: "uncertain", reason: "no-nearest" };
  // With one station there is nothing to confuse it with, whatever the radius.
  if (accuracyMeters <= GOOD_FIX_METERS || ranked.runnerUpDistance === Infinity) {
    return { kind: "reliable" };
  }
  return (ranked.runnerUpDistance - ranked.distance) * 1000 > 2 * accuracyMeters
    ? { kind: "reliable" }
    : { kind: "uncertain", reason: "ambiguous" };
}
