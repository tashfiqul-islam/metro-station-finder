import type { Coordinate } from "@metro/core";

import { reducedMotion } from "../../motion";
import type { BaseMap, FrameRoom, LinePoints, MapTheme, PanePoint } from "./context";
import { DHAKA_RESTRICTION } from "./dhaka-guard";
import { mapToken, resolveMapStyle } from "./map-style";
import type { MapStyleRule, ReadToken } from "./map-style";

/** The options the map is made with: raster, no map ID. */
export interface BaseMapOptions {
  styles: MapStyleRule[];
  colorScheme: "LIGHT" | "DARK";
  backgroundColor: string;
  disableDefaultUI: true;
  clickableIcons: false;
  /** The shell's map is the one keyboard stop and handles the keys itself. */
  keyboardShortcuts: false;
  gestureHandling: "greedy";
  minZoom: number;
  maxZoom: number;
  /** The camera stays over Dhaka. */
  restriction: typeof DHAKA_RESTRICTION;
}

interface Padding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

interface LatLngLike {
  lat(): number;
  lng(): number;
}

/** A div pixel as Google's projection gives and takes it (`google.maps.Point`). */
interface Pixel {
  x: number;
  y: number;
  equals(other: Pixel | null): boolean;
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
  getCenter(): LatLngLike | undefined;
  moveCamera(options: { center?: Coordinate | LatLngLike; zoom?: number }): void;
  getZoom(): number | undefined;
  setZoom(zoom: number): void;
  addListener(event: string, handler: () => void): Listener;
}

/** The parts of `google.maps.OverlayView` the adapter uses, for maps of type `M`. */
interface OverlayLike<M> {
  setMap(map: M | null): void;
  getPanes(): { overlayLayer: Element } | null | undefined;
  getProjection(): {
    fromLatLngToDivPixel(latLng: Coordinate): Pixel | null;
    fromDivPixelToLatLng(pixel: Pixel): LatLngLike | null;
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
  onFail: () => void,
  line: LinePoints,
) => BaseMap | null;

/**
 * How long Google may take, while its frame has room for the line, to report its first visible tiles before the base
 * map is given up. Giving up drops only the base map: the schematic is drawn the whole time, so a long wait costs
 * nothing visible, while a short one would drop the map on a slow but working connection.
 */
export const TILES_WATCHDOG_MS = 20_000;

/** The city's zoom range. */
const MIN_ZOOM = 10;
const MAX_ZOOM = 18;

/** The extent of some points: the line's station coordinates, or a walk and its two ends. */
function lineBounds(points: readonly Coordinate[]): {
  north: number;
  south: number;
  east: number;
  west: number;
} {
  return {
    north: Math.max(...points.map((p) => p.lat)),
    south: Math.min(...points.map((p) => p.lat)),
    east: Math.max(...points.map((p) => p.lng)),
    west: Math.min(...points.map((p) => p.lng)),
  };
}

/**
 * The map frame (the element's parent, `.app__map-frame`) as padding inside the map element: the area our own panels
 * leave clear.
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

/** The least a fit may leave for the points themselves once `room` is taken; under it the room is not. */
const LEAST_FIT_PX = 80;

/** The padding with the room added on each axis that can spare it (a short phone frame cannot). */
function withRoom(padding: Padding, room: FrameRoom, box: DOMRect): Padding {
  const { top, right, bottom, left } = padding;
  const x = box.width - left - right - 2 * room.x >= LEAST_FIT_PX ? room.x : 0;
  const y = box.height - top - bottom - 2 * room.y >= LEAST_FIT_PX ? room.y : 0;
  return { top: top + y, right: right + x, bottom: bottom + y, left: left + x };
}

/**
 * The map already made in an element. React's StrictMode runs an effect twice in development, and each new `Map` is a
 * billable map load, so one element never gets a second map.
 */
const made = new WeakMap<
  HTMLElement,
  (theme: MapTheme, onReady: () => void, onFail: () => void) => BaseMap
>();

/**
 * Makes the one Google base map: raster tiles with no map ID, so the styler arrays apply. Our marks are our own SVG
 * inside this overlay's pane; the pane moves with the map during a drag, and each `draw()` tells the shell to place
 * them again. A theme switch calls `setOptions({ styles })` and never makes another map, because each new map is a
 * billable load.
 *
 * Ready is Google's first `tilesloaded`, not `idle`, which Google also reports over an empty map. A map that reports
 * no tiles within a `TILES_WATCHDOG_MS` window that began and ended with room in its frame calls `onFail`, and the
 * map layer keeps the schematic. While the frame has no room Google has no camera to draw, so windows only wait: a
 * map gets at least the whole budget once it gains its room.
 *
 * A missing token throws here (`MissingMapToken`), before the map is made. A constructor that throws gives null, and
 * the caller reports Maps unavailable.
 *
 * No click handler and no `marker` library: our own svg draws the marks (ADR-0009).
 */
export function createBaseMap<M extends MapLike>(
  library: MapsLibrary<M>,
  element: HTMLElement,
  theme: MapTheme,
  onReady: () => void,
  read: ReadToken,
  onFail: () => void,
  line: LinePoints,
  reduced: () => boolean = reducedMotion,
): BaseMap | null {
  const known = made.get(element);
  if (known !== undefined) return known(theme, onReady, onFail);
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
    restriction: DHAKA_RESTRICTION,
  };
  let map: M;
  try {
    map = new library.Map(element, options);
  } catch {
    // The cause is dropped: its message can carry a URL with the key.
    return null;
  }
  let shown = theme;
  let painted = false;
  let pane: Element | null = null;
  const waiting = new Set<() => void>();
  const failing = new Set<() => void>();
  let handles = 0;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  /** The points of a fit that found no room, fitted at the next resize that leaves some. */
  let pending: { readonly points: readonly Coordinate[]; readonly room: FrameRoom } | null = null;
  /**
   * The framed route, until the rider or a control moves the camera. The sheet can appear or settle later, so a new
   * size of the map's own area frames the route again, clear of the card and the sheet.
   */
  let framed: { readonly points: readonly Coordinate[]; readonly room: FrameRoom } | null = null;
  const release = (): void => {
    framed = null;
  };
  element.addEventListener("pointerdown", release, { capture: true, passive: true });
  element.addEventListener("wheel", release, { capture: true, passive: true });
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
  // Room in the frame, not only a sized element: on a phone a full sheet leaves the map 64 px tall and the frame
  // none, and until the line is fitted Google has no camera and draws no tiles.
  const hasRoom = (): boolean => {
    const padding = framePadding(element);
    const box = element.getBoundingClientRect();
    return (
      box.width - padding.left - padding.right > 0 && box.height - padding.top - padding.bottom > 0
    );
  };
  // Only a window that began with room can give the map up. One that began with none is followed by a fresh window,
  // so a map that gains its room late still gets the whole budget.
  const arm = (): void => {
    if (painted || watchdog !== undefined) return;
    const counting = hasRoom();
    watchdog = setTimeout(() => {
      watchdog = undefined;
      if (counting && hasRoom()) for (const fail of failing) fail();
      else arm();
    }, TILES_WATCHDOG_MS);
  };
  map.addListener("tilesloaded", () => {
    if (painted) return;
    clearTimeout(watchdog);
    watchdog = undefined;
    painted = true;
    for (const ready of waiting) ready();
    waiting.clear();
  });
  // `fitBounds` may animate. Under reduced motion the camera moves at once (`moveCamera`) to the fit worked out on
  // the projection: the largest whole zoom at which the points fit the frame, centred in it. Div pixels scale by 2
  // per zoom level.
  const fitTo = (points: readonly Coordinate[], room: FrameRoom = { x: 0, y: 0 }): void => {
    const box = element.getBoundingClientRect();
    const padding = withRoom(framePadding(element), room, box);
    // A frame with no room waits, and the fit runs when a resize leaves room: Google's fit with padding that fills
    // the map centres it far from the line.
    if (!hasRoom()) {
      pending = { points, room };
      return;
    }
    pending = null;
    // The projection exists once the marks are on the map (`pane`). Whenever the camera cannot be worked out, the fit
    // is `fitBounds`, so Show whole line never does nothing.
    const projection = pane && reduced() ? marks.getProjection() : null;
    const zoom = map.getZoom();
    const bounds = lineBounds(points);
    const { north, south, east, west } = bounds;
    const a = projection?.fromLatLngToDivPixel({ lat: north, lng: west });
    const b = projection?.fromLatLngToDivPixel({ lat: south, lng: east });
    if (!projection || zoom === undefined || !a || !b) {
      map.fitBounds(bounds, padding);
      return;
    }
    const ratio = Math.min(
      (box.width - padding.left - padding.right) / (b.x - a.x),
      (box.height - padding.top - padding.bottom) / (b.y - a.y),
    );
    const fits = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.floor(zoom + Math.log2(ratio))));
    const scale = 2 ** (zoom - fits);
    // shortcut: moves a point Google returned, because `google.maps.Point` lives in the `core` library the app does
    // not load: ADR-0009 fixes the libraries. It relies on Google returning a fresh Point per call; use `new Point` if that changes.
    a.x = (a.x + b.x) / 2 - ((padding.left - padding.right) / 2) * scale;
    a.y = (a.y + b.y) / 2 - ((padding.top - padding.bottom) / 2) * scale;
    const center = projection.fromDivPixelToLatLng(a);
    if (center) map.moveCamera({ center, zoom: fits });
    else map.fitBounds(bounds, padding);
  };
  const fit = (): void => {
    release();
    fitTo(line);
  };
  // A sheet drag resizes the frame on every move and the map only once it rests (`--sheet-rest`), so a framed route
  // follows the map's size alone.
  const resized = new ResizeObserver((entries) => {
    if (pending !== null) fitTo(pending.points, pending.room);
    else if (framed !== null && entries.some(({ target }) => target === element))
      fitTo(framed.points, framed.room);
  });
  const setTheme = (next: MapTheme): void => {
    if (next === shown) return;
    // The tokens already show `next`: the theme changed first.
    map.setOptions({ styles: resolveMapStyle(read) });
    shown = next;
  };
  const attach = (next: MapTheme, ready: () => void, fail: () => void): BaseMap => {
    marks.setMap(map);
    resized.observe(element);
    if (element.parentElement !== null) resized.observe(element.parentElement);
    setTheme(next);
    if (painted) queueMicrotask(ready);
    else waiting.add(ready);
    failing.add(fail);
    handles += 1;
    arm();
    let attached = true;
    return {
      pane: () => pane,
      place: (coordinate): PanePoint | null =>
        marks.getProjection()?.fromLatLngToDivPixel(coordinate) ?? null,
      zoom: () => map.getZoom() ?? null,
      framed: () => framed !== null,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      setTheme,
      panBy: (dx, dy) => {
        release();
        // `panBy` animates. Under reduced motion the camera moves at once (`moveCamera`), to the centre the same
        // pixels away on the projection.
        if (!reduced()) {
          map.panBy(dx, dy);
          return;
        }
        const centre = map.getCenter();
        const projection = marks.getProjection();
        const at =
          centre && projection?.fromLatLngToDivPixel({ lat: centre.lat(), lng: centre.lng() });
        if (!at) return;
        // shortcut: moves the fresh point Google returned (see `fitTo`).
        at.x += dx;
        at.y += dy;
        const center = projection?.fromDivPixelToLatLng(at);
        if (center) map.moveCamera({ center });
      },
      zoomBy: (levels) => {
        release();
        const zoom = map.getZoom();
        if (zoom !== undefined) map.setZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom + levels)));
      },
      fit,
      frame: (points, room = { x: 0, y: 0 }) => {
        framed = { points, room };
        fitTo(points, room);
      },
      destroy: () => {
        if (!attached) return;
        attached = false;
        waiting.delete(ready);
        failing.delete(fail);
        handles -= 1;
        if (handles === 0) {
          clearTimeout(watchdog);
          watchdog = undefined;
          resized.disconnect();
        }
        listeners.clear();
        marks.setMap(null);
      },
    };
  };
  made.set(element, attach);
  fit();
  return attach(theme, onReady, onFail);
}
