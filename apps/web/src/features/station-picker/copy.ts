import { stopText } from "../../stations/stop";

/** All fixed text of a picked station's result. */
export const pickerCopy = {
  stop: stopText,
  // There is no user position, so it never says distance, walk or nearest.
  resultEyebrow: "Station",
  fareLabel: "Single fare from this station",
  fareTo: " to ",
  directions: "Directions in Google Maps",
  newTab: " (opens in a new tab)",
  showOnMap: "Show on map",
} as const;
