import { stopText } from "../../stations/stop";

/** All user-visible copy of the one search field (English only). Fixed text: never an error message. */
export const searchCopy = {
  // The visible label is visually hidden and the placeholder says the same words, so the accessible name and the
  // visible text match (WCAG 2.5.3; handoff revision 10, Product decisions).
  label: "Search a place or station",
  placeholder: "Search a place or station",
  clear: "Clear search",
  locate: "Use my location",
  listLabel: "Suggestions",
  stationsGroup: "Stations",
  placesGroup: "Places",
  // The focused empty field lists the stations picked here before (planning#308).
  recentGroup: "Recent stations",
  // Google's attribution row, right after the list (ADR-0009 amendment 6, planning#243). A name, so never translated.
  attribution: "Google Maps",
  stop: stopText,
  // Places was not asked (offline, unavailable, short text), so only stations were searched.
  noMatch: "No station matches that name.",
  // Places answered too, and nothing matched (planning#303, parity R2).
  noPlaceMatch: "No place or station matches that name.",
  noMatchHint: "Check the spelling, or browse the stations.",
  browse: (count: number): string => `Browse all ${count} stations`,
  // The polite status when focus opens the recents, or Browse all opens every station (planning#304).
  recentCount: (count: number): string =>
    count === 1 ? "1 recent station" : `${count} recent stations`,
  allCount: (count: number): string => `All ${count} stations`,
  // The one polite status after typing: how many stations and places the text matches.
  count: (stations: number, places: number): string => {
    const stationText = stations === 1 ? "1 station" : `${stations} stations`;
    if (places === 0) return stationText;
    return `${stationText}, ${places === 1 ? "1 place" : `${places} places`}`;
  },
} as const;
