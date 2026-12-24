import type { Coordinate } from "@metro/core";

import type { PlaceSuggestion } from "../../adapters/maps/context";
import { isOutside } from "./use-location-outcome";
import type { Outcome } from "./use-location-outcome";

export interface ChosenPlace {
  /** A place chosen in the search field: its result, or the out-of-area notice (planning#336). Takes focus. */
  readonly choose: (
    location: Coordinate,
    place: PlaceSuggestion,
    source: "keyboard" | "pointer",
  ) => void;
  /** The chosen place's location could not be fetched: the field stays and an alert says so. */
  readonly fail: () => void;
}

/**
 * The place half of the slice: a chosen place is the user's latest action, so it supersedes a position fix still
 * on its way. The location goes to the outcome only, never to our Worker (ADR-0009).
 */
export function useChosenPlace(outcome: Outcome): ChosenPlace {
  return {
    choose: (location, place, source) => {
      outcome.beginAction();
      if (isOutside(location)) outcome.showOutside(true, "place", source);
      else outcome.show(location, place, true, source);
    },
    fail: () => outcome.failSearch(),
  };
}
