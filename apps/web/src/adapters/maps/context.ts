import type { AreaBox, Coordinate, WalkingDistanceMeters } from "@metro/core";
import { createContext, useContext } from "react";

/** What the feature knows about Google Maps: nothing Google-shaped crosses this port. */
export type MapsStatus = "idle" | "loading" | "ready" | "unavailable";

/** A place suggestion as the field shows it: plain text, never a Google object. */
export interface PlaceSuggestion {
  /** Google's place id: the key of the option, and what `choose` looks the prediction up by. */
  readonly id: string;
  readonly name: string;
  /** The secondary line (a district or city); empty when Google gave none. */
  readonly detail: string;
  /** The part of `name` the typed text matched (start, end), or null when Google marked none. */
  readonly range: readonly [number, number] | null;
}

/**
 * Place search over the Maps `places` library (ADR-0009 amendment 5). One billing session spans the requests of
 * one search and ends with `choose` (one `fetchFields` for the location) or `abandon`; the adapter owns the token.
 */
export interface PlaceSearchService {
  /**
   * Up to four suggestions for `text` inside `area` (Google's strict restriction, planning#336), in the open session.
   * Rejects with no usable message when Google fails.
   */
  readonly suggest: (text: string, area: AreaBox) => Promise<readonly PlaceSuggestion[]>;
  /** Fetches the location of a suggestion from the latest `suggest` and ends the session. */
  readonly choose: (suggestion: PlaceSuggestion) => Promise<Coordinate>;
  /** Ends the open session without a selection; the next `suggest` starts a new one. */
  readonly abandon: () => void;
}

/** A walking or driving route (planning#355): the same three Essentials fields either way. */
export interface WalkingRoute {
  readonly distance: WalkingDistanceMeters;
  readonly durationSeconds: number;
  /** The route as drawn, from the asked origin to the asked destination (at least two points). */
  readonly path: readonly Coordinate[];
}

export interface RouteService {
  /** Rejects (without a usable message) when no walking route could be computed. */
  readonly walk: (origin: Coordinate, destination: Coordinate) => Promise<WalkingRoute>;
  /** A car route without traffic (`DRIVING`, `TRAFFIC_UNAWARE`: Compute Routes Essentials, planning#355); rejects as `walk`. */
  readonly drive: (origin: Coordinate, destination: Coordinate) => Promise<WalkingRoute>;
}

/**
 * The line's station coordinates, in line order. The caller passes them, and the adapter works out the box the base map
 * fits, so the adapter's chunk holds no station data (planning#265). Place search is restricted to `DHAKA_AREA` instead
 * (planning#336).
 */
export type LinePoints = readonly Coordinate[];

/** Extra room around framed points, in CSS pixels: left and right, top and bottom. */
export interface FrameRoom {
  readonly x: number;
  readonly y: number;
}

/** The theme the base map is drawn in. */
export type MapTheme = "light" | "dark";

/** A point in CSS pixels inside the marks pane (`OverlayView` div pixels). */
export interface PanePoint {
  readonly x: number;
  readonly y: number;
}

/**
 * The Google base map as the shell sees it (planning#197, ADR-0030): plain TypeScript, nothing Google-shaped. The
 * shell draws its own SVG marks inside the map's overlay pane, placed with `place` and redrawn on each `subscribe`
 * call (the `OverlayView` draw); the pane moves with the map while it is dragged, so the marks follow at once.
 */
export interface BaseMap {
  /** The pane the marks are drawn in; null until Google has added the overlay (or after `destroy`). */
  readonly pane: () => Element | null;
  /** Where a coordinate is in the pane now (`fromLatLngToDivPixel`); null until Google has a projection. */
  readonly place: (coordinate: Coordinate) => PanePoint | null;
  /** Google's zoom level; null until the map has one. */
  readonly zoom: () => number | null;
  /** Calls `listener` after each change of the view; returns the unsubscribe. */
  readonly subscribe: (listener: () => void) => () => void;
  /**
   * Restyles the map for `theme` with `setOptions({ styles })` only, the colours read from the tokens again. Never a
   * new map (each one is a billable map load). The same theme again does nothing.
   */
  readonly setTheme: (theme: MapTheme) => void;
  /** Moves the centre by screen pixels (the arrow keys). */
  readonly panBy: (dx: number, dy: number) => void;
  /** Zooms in (+1) or out (-1) one level. */
  readonly zoomBy: (levels: number) => void;
  /** Whether the last `frame` still holds: false once the rider or a control moves the camera. */
  readonly framed: () => boolean;
  /** Fits the whole line inside the map frame (the element's parent). */
  readonly fit: () => void;
  /**
   * Fits these points inside the map frame, as `fit` does the line (a walk and its two ends, planning#345), with this
   * much more room on each side for their labels and the map controls (planning#372).
   */
  readonly frame: (points: readonly Coordinate[], room?: FrameRoom) => void;
  /** Detaches the marks layer and every listener. */
  readonly destroy: () => void;
}

/**
 * Draws the base map into `element` (the shell's `.gmap`) in `theme`; `onReady` runs once, after Google first reports
 * its visible tiles loaded (`tilesloaded`). `onFail` runs when no tiles came in time (planning#241): the caller drops
 * the base map alone, and Places and Routes stay available. Returns null when the map could not be made: the provider
 * is then unavailable and the schematic is drawn. Throws `MissingMapToken` when a map token is not defined (a visible
 * failure, never a guessed colour).
 */
export type BaseMapFactory = (
  element: HTMLElement,
  theme: MapTheme,
  onReady: () => void,
  onFail: () => void,
  line: LinePoints,
) => BaseMap | null;

/**
 * What a feature reads under `MapsProvider` (one, above every screen). Nothing loads until something asks (METRO-114): `idle` is
 * "not asked yet", `load()` asks (idempotent, a no-op without a key), `unavailable` is a missing key or a load
 * that failed.
 */
export interface MapsState {
  readonly status: MapsStatus;
  /** Null until the routes library is ready. */
  readonly routes: RouteService | null;
  /** Null until the places library is ready. */
  readonly places: PlaceSearchService | null;
  /** Asks for the Maps libraries (the map opening on a route that loads Google, a search focus, a route, a map interaction). */
  readonly load: () => void;
  /**
   * Present once the `maps` library is ready, before search and routes are, and kept if those fail; absent when Google
   * refuses the key or the map cannot be made.
   */
  readonly baseMap?: BaseMapFactory;
}

function noop(): void {}

/** Outside a provider (or with no key) Maps is simply unavailable. */
export const UNAVAILABLE: MapsState = {
  status: "unavailable",
  routes: null,
  places: null,
  load: noop,
};

export const MapsContext = createContext<MapsState>(UNAVAILABLE);

export function useMaps(): MapsState {
  return useContext(MapsContext);
}
