import { stopText } from "../../stations/stop";

/** All fixed text of the search field. */
export const searchCopy = {
  // The label is visually hidden and the placeholder says the same words, so name and visible text match (WCAG 2.5.3).
  label: "Search a place or station",
  placeholder: "Search a place or station",
  clear: "Clear search",
  listLabel: "Suggestions",
  stationsGroup: "Stations",
  placesGroup: "Places",
  // The focused empty field lists the stations picked here before.
  recentGroup: "Recent stations",
  // Google's attribution row, right after the list. A name, so never translated.
  attribution: "Google Maps",
  stop: stopText,
  // Places was not asked (offline, unavailable, short text), so only stations were searched.
  noMatch: "No station matches that name.",
  // Places answered too, and nothing matched.
  noPlaceMatch: "No place or station matches that name.",
  noMatchHint: "Check the spelling, or browse the stations.",
  browse: (count: number): string => `Browse all ${count} stations`,
  // The polite status when focus opens the recents, or Browse all opens every station.
  recentCount: (count: number): string =>
    count === 1 ? "1 recent station" : `${count} recent stations`,
  allCount: (count: number): string => `All ${count} stations`,
  // The polite status after typing.
  count: (stations: number, places: number): string => {
    const stationText = stations === 1 ? "1 station" : `${stations} stations`;
    if (places === 0) return stationText;
    return `${stationText}, ${places === 1 ? "1 place" : `${places} places`}`;
  },
} as const;
