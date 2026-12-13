import type { Coordinate, StationId } from "@metro/core";
import { createContext } from "react";

/**
 * What a screen shows on the shell's one map (planning#177, ADR-0030): plain data, never an element. The map layer
 * draws it; the map itself stays mounted across routes. Only this type and the context are in the entry; the hook
 * that sets an overlay (`overlay.ts`) loads with the screens and the map layer.
 */
export interface MapOverlay {
  /** Stations drawn as the focus of the screen (nearest, picked, from, to). */
  readonly highlighted: readonly StationId[];
  /** The user's position: drawn only, never stored, logged or sent to our Worker (ADR-0009). */
  readonly position: Coordinate | null;
  /** A trip between two stations, drawn over the dimmed line. */
  readonly trip: { readonly from: StationId; readonly to: StationId } | null;
}

/** The shown screen's setter, provided per route by `AppRoutes`. */
export const MapOverlayContext = createContext<((overlay: MapOverlay) => void) | null>(null);
