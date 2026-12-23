import { findFare } from "@metro/core";
import type { FareTable, Station } from "@metro/core";

export interface FareRange {
  readonly cheapest: number;
  readonly dearest: number;
}

/**
 * Cheapest and dearest single fare from `from` to every other station of the table. A station whose fare is
 * unknown is left out; with no known fare at all there is no range (null), never a zero.
 */
export function fareRange(
  table: FareTable,
  stations: readonly Station[],
  from: Station,
): FareRange | null {
  const amounts: number[] = [];
  for (const to of stations) {
    if (to.id === from.id) continue;
    const result = findFare(table, from.id, to.id);
    if (result.kind === "fare") amounts.push(result.fare.amount);
  }
  if (amounts.length === 0) return null;
  return { cheapest: Math.min(...amounts), dearest: Math.max(...amounts) };
}

/**
 * The Google Maps directions link for a station. The station's own public coordinate is the only point in it: the
 * destination, or the origin after the directions view's Swap (`from`, planning#355); the other end and the user's
 * position are never in the link (ADR-0009). The travel mode is walking (planning#348 m3) unless the directions view
 * chose the car (planning#355); the mode carries no user data.
 */
export function directionsUrl(
  station: Station,
  mode: "walk" | "drive" = "walk",
  from = false,
): string {
  const { lat, lng } = station.coordinate;
  // planning#355: the car mode, and a swapped route that starts at the station. Either way the station is the only
  // point in the link: the other end is left for Google Maps to ask for (ADR-0009).
  const end = from ? "origin" : "destination";
  const travel = mode === "walk" ? "walking" : "driving";
  return `https://www.google.com/maps/dir/?api=1&${end}=${lat.toFixed(6)},${lng.toFixed(6)}&travelmode=${travel}`;
}

/** "05" for the fifth station of the line, as the roundel shows it. */
export function stopLabel(position: number): string {
  return String(position).padStart(2, "0");
}
