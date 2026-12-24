import { stationId } from "./station.ts";
import type { StationId } from "./station.ts";

/**
 * The 16 Line 6 station ids, north to south, the same as in `baselineDataset`. A module of its own, so code that only
 * checks an id does not load the coordinates and fares.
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
