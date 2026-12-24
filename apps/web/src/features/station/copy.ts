import { stopText } from "../../stations/stop";

/** All fixed text of Station detail. The Directions link and "Show on map" read as `pickerCopy`'s own. */
export const stationCopy = {
  /** The document title and the empty state's heading. */
  title: "Station",
  /** The document title of one station's detail: "Farmgate station". */
  pageTitle: (name: string): string => `${name} station`,
  back: "Back",
  stop: stopText,
  position: "Position on the line",
  coordinates: "Coordinates",
  /** "23.77853, 90.38011": the station's public coordinate. */
  coordinate: (lat: number, lng: number): string => `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
  setOrigin: "Set as origin",
  setDestination: "Set as destination",
  faresFromHere: "Fares from here",
  /** Explains the second figure of each fare row. */
  cardLegend: "Lower figure: with MRT or Rapid Pass.",
  emptyText: "Choose a station on the line",
  /** A link named a station the line lacks. */
  unknown: "The link’s station isn’t on Line 6.",
  emptyLink: "Go to Nearby",
} as const;
