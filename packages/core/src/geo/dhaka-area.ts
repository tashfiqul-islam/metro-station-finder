import type { Coordinate } from "./coordinate.ts";

/** A box in degrees, in the shape of Google's `LatLngBoundsLiteral`. */
export interface AreaBox {
  readonly north: number;
  readonly south: number;
  readonly east: number;
  readonly west: number;
}

/**
 * The Dhaka city area the app serves (planning#336): the bounding box of the Dhaka Metropolitan boundary
 * (ঢাকা মহানগর), OpenStreetMap relation 13663697, as Nominatim reported it on 2026-12-23 (Web-verified; data
 * © OpenStreetMap contributors, ODbL). Place search is restricted to it and a position or place outside it gets
 * no nearest station. shortcut: a box, not the boundary polygon, so a few edge areas outside the city count as
 * inside; use the polygon if riders there get wrong answers.
 */
export const DHAKA_AREA: AreaBox = Object.freeze({
  north: 23.9000986,
  south: 23.668097,
  east: 90.5125674,
  west: 90.3297837,
});

/** True when the point lies in the Dhaka area, edges included. An invalid (NaN) point is outside. */
export function isInDhakaArea({ lat, lng }: Coordinate): boolean {
  return (
    lat >= DHAKA_AREA.south &&
    lat <= DHAKA_AREA.north &&
    lng >= DHAKA_AREA.west &&
    lng <= DHAKA_AREA.east
  );
}
