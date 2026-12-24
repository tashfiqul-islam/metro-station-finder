import { baselineDataset, findNearestStation, isInDhakaArea } from "@metro/core";
import type { Coordinate, StationId } from "@metro/core";
import { useEffect, useRef, useState } from "react";

import type { PlaceSuggestion } from "../../adapters/maps/context";

export const stations = baselineDataset.stations;

/** What the screen needs from a location result: the station to highlight and, for a device fix, the user pin. */
export interface LocationOutcome {
  readonly stationId: StationId | null;
  /** The device position, for the map pin; null for a searched place (it is not where the user is). */
  readonly position: Coordinate | null;
  /** The rider's end of the route (the device position or the searched place), start or destination; null with no station. */
  readonly origin: Coordinate | null;
}

/** A refusal or a position that could not be used. `meters` is the rough fix's radius, null when unknown. */
export type Notice =
  | { readonly kind: "denied"; readonly focus: boolean }
  | { readonly kind: "unavailable"; readonly focus: boolean }
  | { readonly kind: "rough"; readonly meters: number | null; readonly focus: boolean }
  | {
      readonly kind: "outside";
      readonly focus: boolean;
      /** A searched place, not the device position: the notice does not suggest searching for a place again. */
      readonly place: boolean;
      /** How that place was chosen: after a pointer the notice takes focus without a ring; undefined for a device fix. */
      readonly source: "keyboard" | "pointer" | undefined;
    };

/** Where a location result came from: a good device fix or a place the user searched for. Both ask for one walking route. */
type LocationSource = "device" | "place";

interface ShownResult {
  readonly origin: Coordinate;
  /** The chosen place, named in the directions view and its link; null for the device position (planning#371). */
  readonly place: PlaceSuggestion | null;
  readonly focus: boolean;
  /** How the place was chosen: after a pointer the heading takes focus without a ring; undefined for a device fix. */
  readonly source: "keyboard" | "pointer" | undefined;
  /** Counts results, so a second result at the same point still mounts a new one and moves focus. */
  readonly seq: number;
}

interface Arguments {
  /** A location result appeared (the outcome), or a rough fix or a device fix outside the Dhaka area cleared it (null). */
  readonly onLocation?: ((outcome: LocationOutcome | null) => void) | undefined;
  /** Locating began, a result appeared or a notice showed: the screen snaps its sheet to half. */
  readonly onSettle?: (() => void) | undefined;
}

/**
 * A valid point outside the Dhaka area (planning#336): it gets the out-of-area notice, never a station or a walking
 * route. An invalid point is not "outside": it keeps the usual empty state.
 */
export function isOutside(point: Coordinate): boolean {
  return !isInDhakaArea(point) && findNearestStation(stations, point).kind === "nearest";
}

/**
 * The one outcome of the location controls: the locating status, a notice or a result, and a failed place search.
 * Every change reports to the screen (`onLocation`, `onSettle`). `beginAction` and `isLatest` order the user's
 * actions: a slower earlier action (a position fix, say) must not overwrite a later one, and unmounting supersedes
 * every action still on its way.
 */
export function useLocationOutcome({ onLocation, onSettle }: Arguments) {
  const [locating, setLocating] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [shown, setShown] = useState<ShownResult | null>(null);
  /** A chosen place's location could not be fetched: the field stays, the alert says so. */
  const [searchFailed, setSearchFailed] = useState(false);
  /** Counts user actions; a slower earlier action (a position fix, say) must not overwrite a later one. */
  const latestAction = useRef(0);
  const results = useRef(0);

  useEffect(
    () => () => {
      latestAction.current += 1;
    },
    [],
  );

  /** The nearest station could be wrong: show no result and no pin. The position is dropped. */
  function showNotice(next: Notice): void {
    setLocating(false);
    setNotice(next);
    if (next.focus) onSettle?.();
  }

  return {
    locating,
    notice,
    shown,
    searchFailed,
    /** Starts a new user action and returns its number. */
    beginAction(): number {
      latestAction.current += 1;
      return latestAction.current;
    },
    /** False once a later action began or the slice unmounted. */
    isLatest(action: number): boolean {
      return action === latestAction.current;
    },
    /** Use my location began: no notice, the status shows, the sheet settles. */
    startLocating(): void {
      setNotice(null);
      setLocating(true);
      onSettle?.();
    },
    /** A station pick: the status and any stale notice go at once. */
    clearForPick(): void {
      setLocating(false);
      setNotice(null);
    },
    /** Clear search (planning#348 M3): no result, notice or status, and an answer still on its way is ignored. */
    clear(): void {
      latestAction.current += 1;
      setLocating(false);
      setNotice(null);
      setShown(null);
      setSearchFailed(false);
    },
    failSearch(): void {
      setSearchFailed(true);
    },
    /** The result for a good device fix (no place) or a chosen place; `focus` false keeps focus and the sheet where they are. */
    show(
      origin: Coordinate,
      place: PlaceSuggestion | null,
      focus: boolean,
      source?: "keyboard" | "pointer",
    ): void {
      const next = findNearestStation(stations, origin);
      results.current += 1;
      setSearchFailed(false);
      setLocating(false);
      setNotice(null);
      setShown({ origin, place, focus, source, seq: results.current });
      onLocation?.({
        stationId: next.kind === "nearest" ? next.station.id : null,
        position: place === null && next.kind === "nearest" ? origin : null,
        origin: next.kind === "nearest" ? origin : null,
      });
      if (focus) onSettle?.();
    },
    showNotice,
    /**
     * A position or place outside the Dhaka area: drop any result and its pin, request no route, show the notice. A
     * chosen place is the user's new current result, so it replaces a picked station with "no station"; a device fix
     * only clears a location result, as a rough fix does (METRO-113).
     */
    showOutside(focus: boolean, from: LocationSource, source?: "keyboard" | "pointer"): void {
      setSearchFailed(false);
      setShown(null);
      onLocation?.(from === "place" ? { stationId: null, position: null, origin: null } : null);
      showNotice({ kind: "outside", focus, place: from === "place", source });
    },
    /** A rough fix clears the earlier location result, requests no route and keeps no pin. */
    showRough(meters: number | null, focus: boolean): void {
      setShown(null);
      onLocation?.(null);
      showNotice({ kind: "rough", meters, focus });
    },
  };
}

export type Outcome = ReturnType<typeof useLocationOutcome>;
