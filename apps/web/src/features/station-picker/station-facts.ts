import { findFare } from "@metro/core";
import type { FareTable, MapsPlace, Station } from "@metro/core";

import type { PlaceSuggestion } from "../../adapters/maps/context";
import type { TravelMode } from "../../adapters/maps/routes";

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
 * The most of a name a link carries, in characters. A Google Maps URL holds at most 2,048 characters and a Bangla
 * letter takes nine of them encoded; the place ID, not the name, decides which place opens.
 */
const MAX_NAME = 120;

/** A place chosen in the search as an end of the link: its name with its detail line, and its Google place ID. */
export function placeEnd({ name, detail, id }: PlaceSuggestion): MapsPlace {
  return { name: detail === "" ? name : `${name}, ${detail}`, placeId: id };
}

/**
 * The Google Maps directions link between two ends, each a name with its place ID, so Google shows both real names
 * (planning#371; https://developers.google.com/maps/documentation/urls/get-started, read 2026-12-24). An end is null
 * when the link does not say it: the device position is always null, and no coordinate can be passed at all
 * (ADR-0009). Google starts an omitted origin at the rider's position; an omitted destination stays empty, for the
 * rider to enter.
 */
export function directionsUrl(
  origin: MapsPlace | null,
  destination: MapsPlace | null,
  mode: TravelMode,
): string {
  const query = new URLSearchParams({ api: "1" });
  for (const [end, place] of Object.entries({ origin, destination })) {
    if (place === null) continue;
    query.set(end, Array.from(place.name).slice(0, MAX_NAME).join(""));
    query.set(`${end}_place_id`, place.placeId);
  }
  query.set("travelmode", mode === "walk" ? "walking" : "driving");
  return `https://www.google.com/maps/dir/?${query.toString()}`;
}

/** "05" for the fifth station of the line, as the roundel shows it. */
export function stopLabel(position: number): string {
  return String(position).padStart(2, "0");
}
