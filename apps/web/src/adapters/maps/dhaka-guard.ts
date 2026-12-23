import { DHAKA_AREA, isInDhakaArea } from "@metro/core";
import type { AreaBox, Coordinate } from "@metro/core";

/**
 * The adapter's Dhaka-only guard (planning#358, ADR-0041): every Google request that names a point or an area calls
 * this first, so nothing outside `DHAKA_AREA` reaches Google whatever a feature asks. A refusal is a plain error with
 * no coordinate in its message; the caller's existing failure path shows its fixed copy.
 */
export function requireInDhaka(...points: readonly Coordinate[]): void {
  if (!points.every(isInDhakaArea)) throw new Error("Outside the Dhaka area");
}

/**
 * Refuses an area that reaches outside `DHAKA_AREA` (both corners inside means the whole box is), and an inverted box
 * (`east < west` or `north < south`), whose corners can both be inside while it wraps the rest of the world.
 */
export function requireDhakaBox({ north, south, east, west }: AreaBox): void {
  if (east < west || north < south) throw new Error("Not an area box");
  requireInDhaka({ lat: north, lng: east }, { lat: south, lng: west });
}

/**
 * The base map's camera limit: `DHAKA_AREA` with a 0.05 degree margin (about 5.5 km), so a place at the city's edge
 * is not pinned to the screen edge. Relaxed bounds (`strictBounds: false`, Google's default) let the whole box come
 * into view on a wide screen, which keeps the line's fit; strict bounds would force a closer zoom there.
 */
const MARGIN = 0.05;
export const DHAKA_RESTRICTION = Object.freeze({
  latLngBounds: Object.freeze({
    north: DHAKA_AREA.north + MARGIN,
    south: DHAKA_AREA.south - MARGIN,
    east: DHAKA_AREA.east + MARGIN,
    west: DHAKA_AREA.west - MARGIN,
  }),
  strictBounds: false,
} as const);
