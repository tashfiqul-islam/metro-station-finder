import { stationId } from "./station.ts";
import type { StationId } from "./station.ts";

/**
 * The 16 Line 6 station ids, north to south: the same ids as `baselineDataset` (its test checks they match). A
 * module of its own, so code that only checks an id (the web app's URL params, METRO-169) need not load the
 * dataset with its coordinates and fares.
 */
export const stationIds: readonly StationId[] = [
  "uttara-north",
  "uttara-center",
  "uttara-south",
  "pallabi",
  "mirpur-11",
  "mirpur-10",
  "kazipara",
  "shewrapara",
  "agargaon",
  "bijoy-sharani",
  "farmgate",
  "karwan-bazar",
  "shahbagh",
  "dhaka-university",
  "bangladesh-secretariat",
  "motijheel",
].map(stationId);

/** A station id that names a station on the line, not merely one shaped like an id. */
export function isKnownStationId(value: unknown): value is StationId {
  return stationIds.some((id) => id === value);
}
