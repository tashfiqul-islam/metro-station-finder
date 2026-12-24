import type { Coordinate } from "../geo/coordinate.ts";

declare const stationIdBrand: unique symbol;

/** Stable station identity: a lowercase ASCII kebab-case slug. Never derived from array position. */
export type StationId = string & { readonly [stationIdBrand]: true };

/** A place as Google Maps knows it: the two values its directions links take for one end. */
export interface MapsPlace {
  readonly name: string;
  /** Google's place ID. Google's terms exempt it from their caching limits, so it may be stored. */
  readonly placeId: string;
}

export interface Station {
  readonly id: StationId;
  /** The display name. */
  readonly name: string;
  /** The operator's (DMTCL) Bangla name, in NFC. Search matches it and screens show it under the name. */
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
