import { stopText } from "../../stations/stop";

/**
 * All fixed text of Station detail (English only), from `screens/station.*` of handoff revision 10 (its revision 1
 * strings are unchanged and the screens are their source, handoff.md "String catalogue"). The Directions link and
 * "Show on map" read as the picked-station result's own (`pickerCopy`), so the two always agree.
 */
export const stationCopy = {
  /** The document title and the empty state's heading. */
  title: "Station",
  /** The document title of one station's detail (planning#300): "Farmgate station". */
  pageTitle: (name: string): string => `${name} station`,
  back: "Back",
  stop: stopText,
  position: "Position on the line",
  coordinates: "Coordinates",
  /** "23.77853, 90.38011": the station's public coordinate, five decimals as the handoff draws it. */
  coordinate: (lat: number, lng: number): string => `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
  setOrigin: "Set as origin",
  setDestination: "Set as destination",
  faresFromHere: "Fares from here",
  /** Explains the second figure of each fare row (planning#361). */
  cardLegend: "Lower figure: with MRT or Rapid Pass.",
  emptyText: "Choose a station on the line",
  /** A link named a station the line lacks (planning#335), worded as Route and fare's unknown end. */
  unknown: "The link’s station isn’t on Line 6.",
  emptyLink: "Go to Nearby",
} as const;
