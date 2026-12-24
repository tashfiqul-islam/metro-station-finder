import type { Coordinate } from "@metro/core";
import { useRef } from "react";

import type { PlaceSearchService, PlaceSuggestion } from "../../adapters/maps/context";

/** How an option was chosen: only a keyboard choice shows the focus ring on what takes focus next. */
export type ChoiceSource = "keyboard" | "pointer";

interface Arguments {
  readonly service: PlaceSearchService | null;
  /** The place's location arrived and no later choice or clear came first. */
  readonly onPlace: (location: Coordinate, place: PlaceSuggestion, source: ChoiceSource) => void;
  /** It could not be fetched (or Places is not there). Carries no cause on purpose. */
  readonly onPlaceFailure: () => void;
}

export interface PlaceChoice {
  /** Fetches the suggestion's location through the adapter and reports it. */
  readonly choose: (suggestion: PlaceSuggestion, source: ChoiceSource) => void;
  /** A later choice, clear or keystroke: a location still on its way is dropped. */
  readonly cancel: () => void;
}

/**
 * Turns a chosen suggestion into a location through the Maps adapter. Only the newest choice reports. The location goes
 * to the caller only, never to our Worker.
 */
export function usePlaceChoice({ service, onPlace, onPlaceFailure }: Arguments): PlaceChoice {
  /** Counts choices and clears, so a place answering after a later one is dropped. */
  const latest = useRef(0);

  async function fetchLocation(
    from: PlaceSearchService,
    suggestion: PlaceSuggestion,
    source: ChoiceSource,
    mine: number,
  ): Promise<void> {
    try {
      const location = await from.choose(suggestion);
      if (mine === latest.current) onPlace(location, suggestion, source);
    } catch {
      // The cause is dropped on purpose: its message can carry the typed text or a coordinate.
      if (mine === latest.current) onPlaceFailure();
    }
  }

  return {
    choose: (suggestion, source) => {
      latest.current += 1;
      if (service === null) {
        onPlaceFailure();
        return;
      }
      void fetchLocation(service, suggestion, source, latest.current);
    },
    cancel: () => {
      latest.current += 1;
    },
  };
}
