import type { Coordinate, StationId } from "@metro/core";
import { createContext, useContext, useEffect } from "react";

/**
 * What a screen shows on the shell's one map (planning#177, ADR-0030): plain data, never an element. The map layer
 * draws it; the map itself stays mounted across routes.
 */
export interface MapOverlay {
  /** Stations drawn as the focus of the screen (nearest, picked, from, to). */
  readonly highlighted: readonly StationId[];
  /** The user's position: drawn only, never stored, logged or sent to our Worker (ADR-0009). */
  readonly position: Coordinate | null;
  /** A trip between two stations, drawn over the dimmed line. */
  readonly trip: { readonly from: StationId; readonly to: StationId } | null;
}

/** A screen that shows nothing on the map. */
export const NO_OVERLAY: MapOverlay = { highlighted: [], position: null, trip: null };

/** Whether two overlays draw the same thing, so an unchanged one causes no update. */
export function sameOverlay(a: MapOverlay, b: MapOverlay): boolean {
  return (
    a.highlighted.length === b.highlighted.length &&
    a.highlighted.every((id, index) => id === b.highlighted[index]) &&
    a.position?.lat === b.position?.lat &&
    a.position?.lng === b.position?.lng &&
    a.trip?.from === b.trip?.from &&
    a.trip?.to === b.trip?.to
  );
}

/** The shown screen's setter, provided per route by `AppRoutes`. */
export const MapOverlayContext = createContext<((overlay: MapOverlay) => void) | null>(null);

/**
 * Shows `overlay` on the shell's map while this screen is the one on show. A hidden screen keeps its overlay, and
 * only the shown route's overlay is drawn, so leaving a route never leaves its marks on another. Throws outside
 * `AppRoutes`, so a misplaced screen fails visibly.
 */
export function useMapOverlay(overlay: MapOverlay): void {
  const set = useContext(MapOverlayContext);
  useEffect(() => {
    if (set === null) throw new Error("useMapOverlay needs AppRoutes");
    set(overlay);
  }, [set, overlay]);
}
