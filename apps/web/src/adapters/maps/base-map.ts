import { baselineDataset } from "@metro/core";
import type { Coordinate } from "@metro/core";

import { reducedMotion } from "../../motion";
import type { BaseMap, MapTheme, PanePoint } from "./context";
import { mapToken, resolveMapStyle } from "./map-style";
import type { MapStyleRule, ReadToken } from "./map-style";

/** The options the map is made with: the handoff's list (Map, Base: Google Maps), raster, no map ID. */
export interface BaseMapOptions {
  styles: MapStyleRule[];
  colorScheme: "LIGHT" | "DARK";
  backgroundColor: string;
  disableDefaultUI: true;
  clickableIcons: false;
  /** The shell's map is the one keyboard stop and handles the keys itself (arrows pan 60 px, ADR-0030). */
  keyboardShortcuts: false;
  gestureHandling: "greedy";
  minZoom: number;
  maxZoom: number;
}

interface Padding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

interface Listener {
  remove: () => void;
}

/**
 * The parts of `google.maps.Map` the adapter uses. Methods, not function properties, so Google's own classes fit
 * these shapes (method parameters are compared both ways).
 */
interface MapLike {
  setOptions(options: { styles: MapStyleRule[] }): void;
  fitBounds(
    bounds: { north: number; south: number; east: number; west: number },
    padding: Padding,
  ): void;
  panBy(x: number, y: number): void;
  getCenter(): { lat(): number; lng(): number } | undefined;
  moveCamera(options: { center: Coordinate }): void;
  getZoom(): number | undefined;
  setZoom(zoom: number): void;
  addListener(event: string, handler: () => void): Listener;
}

/** The parts of `google.maps.OverlayView` the adapter uses, for maps of type `M`. */
interface OverlayLike<M> {
  setMap(map: M | null): void;
  getPanes(): { overlayLayer: Element } | null | undefined;
  getProjection(): {
    fromLatLngToDivPixel(latLng: Coordinate): { x: number; y: number } | null;
  } | null;
}

/** The `maps` library: Google's in the app, a fake in tests. */
export interface MapsLibrary<M extends MapLike> {
  readonly Map: new (element: HTMLElement, options: BaseMapOptions) => M;
  readonly OverlayView: new () => OverlayLike<M>;
}

/** `createBaseMap` with its library bound: what the loader hands the provider. */
export type MakeBaseMap = (
  element: HTMLElement,
  theme: MapTheme,
  onReady: () => void,
  read: ReadToken,
) => BaseMap | null;

/** The handoff's zoom range for the city. */
const MIN_ZOOM = 10;
const MAX_ZOOM = 18;

/** The line's extent, from the core dataset (no copied coordinates). */
function lineBounds(): { north: number; south: number; east: number; west: number } {
  const points = baselineDataset.stations.map((station) => station.coordinate);
  return {
    north: Math.max(...points.map((p) => p.lat)),
    south: Math.min(...points.map((p) => p.lat)),
    east: Math.max(...points.map((p) => p.lng)),
    west: Math.min(...points.map((p) => p.lng)),
  };
}

/**
 * The map frame (the element's parent, `.app__map-frame`) as padding inside the map element: the map fills the map
 * slot, and the frame is the area our own panels leave clear (the handoff's camera padding).
 */
function framePadding(element: HTMLElement): Padding {
  const map = element.getBoundingClientRect();
  const frame = element.parentElement?.getBoundingClientRect() ?? map;
  return {
    top: Math.max(0, frame.top - map.top),
    right: Math.max(0, map.right - frame.right),
    bottom: Math.max(0, map.bottom - frame.bottom),
    left: Math.max(0, frame.left - map.left),
  };
}

/**
 * The map already made in an element, re-attached on a second call: React's StrictMode runs an effect twice in
 * development, and each new `Map` is a billable map load, so one element never gets a second map.
 */
const made = new WeakMap<HTMLElement, (theme: MapTheme, onReady: () => void) => BaseMap>();

/**
 * Makes the one Google base map (planning#197): the `Map` class, which draws raster tiles, with no map ID, so the
 * styler arrays apply. Our marks stay our own SVG, drawn by the shell inside this overlay's pane (`overlayLayer`)
 * and placed with `fromLatLngToDivPixel`, as the handoff asks: the pane moves with the map during a drag, and each
 * `draw()` tells the shell to place them again. A theme switch calls `setOptions({ styles })` and nothing else
 * (`colorScheme` and `backgroundColor` are initial-only), and never makes another map, because each new map is a
 * billable map load. No click handler and no marker library (ADR-0009 amendment 4).
 *
 * The styles are read before the map is made, so a missing token throws here (`MissingMapToken`) and the map layer's
 * boundary shows it. A constructor that throws gives null, and the caller reports Maps unavailable. A second call for
 * the same element re-attaches the map it already has.
 */
export function createBaseMap<M extends MapLike>(
  library: MapsLibrary<M>,
  element: HTMLElement,
  theme: MapTheme,
  onReady: () => void,
  read: ReadToken,
  reduced: () => boolean = reducedMotion,
): BaseMap | null {
  const known = made.get(element);
  if (known !== undefined) return known(theme, onReady);
  const options: BaseMapOptions = {
    styles: resolveMapStyle(read),
    colorScheme: theme === "dark" ? "DARK" : "LIGHT",
    backgroundColor: mapToken(read, "--color-map-bg"),
    disableDefaultUI: true,
    clickableIcons: false,
    keyboardShortcuts: false,
    gestureHandling: "greedy",
    minZoom: MIN_ZOOM,
    maxZoom: MAX_ZOOM,
  };
  let map: M;
  try {
    map = new library.Map(element, options);
  } catch {
    // The cause is dropped: its message can carry a URL with the key.
    return null;
  }
  let shown = theme;
  let idled = false;
  let pane: Element | null = null;
  const waiting = new Set<() => void>();
  const listeners = new Set<() => void>();
  class Marks extends library.OverlayView {
    onAdd(): void {
      pane = this.getPanes()?.overlayLayer ?? null;
    }
    draw(): void {
      for (const listener of listeners) listener();
    }
    onRemove(): void {
      pane = null;
    }
  }
  const marks = new Marks();
  map.addListener("idle", () => {
    if (idled) return;
    idled = true;
    for (const ready of waiting) ready();
    waiting.clear();
  });
  // shortcut: under reduced motion the fit and the zoom keys still use `fitBounds`, which "may cause a smooth
  // animation", and `setZoom`, whose entry says nothing on animation (Maps JavaScript reference "Map", read
  // 2026-12-14). Routing them through `moveCamera` measured +253 gzip bytes in this chunk, and the deferred shell has
  // 5 left (planning#230); do it when the owner raises that limit.
  const fit = (): void => map.fitBounds(lineBounds(), framePadding(element));
  const setTheme = (next: MapTheme): void => {
    if (next === shown) return;
    // The tokens already show `next` (the theme attribute or the OS preference changed first).
    map.setOptions({ styles: resolveMapStyle(read) });
    shown = next;
  };
  const attach = (next: MapTheme, ready: () => void): BaseMap => {
    marks.setMap(map);
    setTheme(next);
    if (idled) queueMicrotask(ready);
    else waiting.add(ready);
    let attached = true;
    return {
      pane: () => pane,
      place: (coordinate): PanePoint | null =>
        marks.getProjection()?.fromLatLngToDivPixel(coordinate) ?? null,
      zoom: () => map.getZoom() ?? null,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      setTheme,
      panBy: (dx, dy) => {
        // Google animates a pan shorter than the map (`panBy`, Context7-verified, Maps JavaScript reference "Map").
        // Under reduced motion the camera moves at once (`moveCamera`, "without animation"), to the centre the same
        // pixels away, measured on the projection.
        if (!reduced()) {
          map.panBy(dx, dy);
          return;
        }
        const centre = map.getCenter();
        const projection = marks.getProjection();
        if (centre === undefined || projection === null) return;
        const here = { lat: centre.lat(), lng: centre.lng() };
        const at = projection.fromLatLngToDivPixel(here);
        const step = projection.fromLatLngToDivPixel({
          lat: here.lat + 0.01,
          lng: here.lng + 0.01,
        });
        if (at === null || step === null || step.x === at.x || step.y === at.y) return;
        map.moveCamera({
          center: {
            lat: here.lat + (dy * 0.01) / (step.y - at.y),
            lng: here.lng + (dx * 0.01) / (step.x - at.x),
          },
        });
      },
      zoomBy: (levels) => {
        const zoom = map.getZoom();
        if (zoom !== undefined) map.setZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom + levels)));
      },
      fit,
      destroy: () => {
        if (!attached) return;
        attached = false;
        waiting.delete(ready);
        listeners.clear();
        marks.setMap(null);
      },
    };
  };
  made.set(element, attach);
  fit();
  return attach(theme, onReady);
}
