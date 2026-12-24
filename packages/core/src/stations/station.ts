import type { Coordinate } from "../geo/coordinate.ts";

declare const stationIdBrand: unique symbol;

/** Stable station identity: a lowercase ASCII kebab-case slug. Never derived from array position. */
export type StationId = string & { readonly [stationIdBrand]: true };

/** A place as Google Maps knows it: the two values its directions links take for one end (planning#371). */
export interface MapsPlace {
  readonly name: string;
  /** Google's place ID, exempt from its caching limits, so it may be stored (ADR-0009). */
  readonly placeId: string;
}

export interface Station {
  readonly id: StationId;
  /** Proposed canonical display name. */
  readonly name: string;
  /**
   * Optional Bangla name, the operator's (DMTCL) spelling in NFC. Station search matches it (planning#359); the
   * directions view and the station page show it under the name (planning#355).
   */
  readonly bn?: string;
  readonly coordinate: Coordinate;
  /** Other exact, case-sensitive labels (legacy and common romanised spellings) that resolve to this station. */
  readonly aliases: readonly string[];
  /** The station on Google Maps: Google's own name, not ours, with its place ID. */
  readonly maps: MapsPlace;
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

export function isStationId(value: unknown): value is StationId {
  return typeof value === "string" && SLUG.test(value);
}

export function stationId(value: string): StationId {
  if (!isStationId(value)) throw new RangeError(`Invalid station id: ${JSON.stringify(value)}`);
  return value;
}
