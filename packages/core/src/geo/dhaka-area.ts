import type { Coordinate } from "./coordinate.ts";
import { geographicDistanceKm } from "./distance.ts";

/** A box in degrees, in the shape of Google's `LatLngBoundsLiteral`. */
export interface AreaBox {
  readonly north: number;
  readonly south: number;
  readonly east: number;
  readonly west: number;
}

/**
 * The Dhaka city area the app serves: the bounding box of the Dhaka Metropolitan boundary, OpenStreetMap relation
 * 13663697 (© OpenStreetMap contributors, ODbL). Place search is restricted to it, and a position or place outside it
 * gets no nearest station. shortcut: a box, not the boundary polygon, so a few edge areas outside the city count as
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

/**
 * True when a device fix's accuracy circle (radius in metres) reaches the Dhaka area, so the device may be inside it.
 * The gap is measured to the point clamped to the box, close enough for a box this small. An unknown radius (missing,
 * NaN, infinite or negative) judges the point alone; an invalid (NaN) point never reaches the area.
 */
export function mayReachDhakaArea(point: Coordinate, accuracyMeters?: number): boolean {
  if (accuracyMeters === undefined || !Number.isFinite(accuracyMeters) || accuracyMeters < 0)
    return isInDhakaArea(point);
  const nearest = {
    lat: Math.min(DHAKA_AREA.north, Math.max(DHAKA_AREA.south, point.lat)),
    lng: Math.min(DHAKA_AREA.east, Math.max(DHAKA_AREA.west, point.lng)),
  };
  return geographicDistanceKm(point, nearest) * 1000 <= accuracyMeters;
}
