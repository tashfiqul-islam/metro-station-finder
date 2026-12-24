import type { Coordinate } from "@metro/core";

import { reducedMotion } from "../../motion";
import type { BaseMap, FrameRoom, LinePoints, MapTheme, PanePoint } from "./context";
import { DHAKA_RESTRICTION } from "./dhaka-guard";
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
  /** planning#358: the camera stays over Dhaka (`MapOptions.restriction`, Maps JavaScript reference "Map"). */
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
 * How long Google may take, while its frame has room for the line, to report its first visible tiles before the base map is
 * given up (planning#241). Giving up drops only the base map: the schematic stays, and place search and routes keep
 * working. The schematic is drawn the whole time, so a long wait costs nothing visible, while a short one would drop
 * the base map on a slow but working connection for the rest of the visit. 20 s is the budget the script itself gets
 * (`LOAD_WATCHDOG_MS`).
 */
export const TILES_WATCHDOG_MS = 20_000;

/** The handoff's zoom range for the city. */
const MIN_ZOOM = 10;
const MAX_ZOOM = 18;

/**
 * The extent of some points: the line's, from the station coordinates the caller passes (planning#265: no station
 * data in this chunk), or a walk's and its two ends (planning#345).
 */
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

/** The least a fit may leave for the points themselves once `room` is taken; under it the room is not. */
const LEAST_FIT_PX = 80;

/** The padding with the room added on each axis that can spare it (a short phone frame cannot, planning#372). */
function withRoom(padding: Padding, room: FrameRoom, box: DOMRect): Padding {
  const { top, right, bottom, left } = padding;
  const x = box.width - left - right - 2 * room.x >= LEAST_FIT_PX ? room.x : 0;
  const y = box.height - top - bottom - 2 * room.y >= LEAST_FIT_PX ? room.y : 0;
  return { top: top + y, right: right + x, bottom: bottom + y, left: left + x };
}

/**
 * The map already made in an element, re-attached on a second call: React's StrictMode runs an effect twice in
 * development, and each new `Map` is a billable map load, so one element never gets a second map.
 */
const made = new WeakMap<
  HTMLElement,
  (theme: MapTheme, onReady: () => void, onFail: () => void) => BaseMap
>();

/**
 * Makes the one Google base map (planning#197): the `Map` class, which draws raster tiles, with no map ID, so the
 * styler arrays apply. Our marks stay our own SVG, drawn by the shell inside this overlay's pane (`overlayLayer`)
 * and placed with `fromLatLngToDivPixel`, as the handoff asks: the pane moves with the map during a drag, and each
 * `draw()` tells the shell to place them again. A theme switch calls `setOptions({ styles })` and nothing else
 * (`colorScheme` and `backgroundColor` are initial-only; `map.css` clears Google's frame so `.gmap`'s own themed
 * background shows between tiles, planning#365), and never makes another map, because each new map is a billable map
 * load. No click handler and no marker library (ADR-0009 amendment 4).
 *
 * Ready is Google's first `tilesloaded` ("when the visible tiles have finished loading", Maps JavaScript reference
 * "Map", Context7, read 2026-12-15), not `idle`, which the owner's run saw reported over an empty map (planning#241).
 * A map that reports no tiles within a `TILES_WATCHDOG_MS` window that began, and ended, with room in its frame calls
 * `onFail`: the map layer then drops the base map alone and keeps the schematic, never an empty map area. While the
 * frame has no room (a short viewport, or a full sheet over a phone's map, planning#353) the line is not fitted and
 * Google has no camera to draw, so windows only wait. The first window that starts with room is a fresh one, so a map
 * gets the whole budget from then: at least 20 s after it gains its room, and at most 40 s, as the room is read when
 * each window starts and ends.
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
  /** The points of a fit that found no room, fitted at the next resize that leaves some (planning#347). */
  let pending: { readonly points: readonly Coordinate[]; readonly room: FrameRoom } | null = null;
  /**
   * planning#372: the framed route, until the rider or a control moves the camera. The sheet can appear or settle after
   * the frame was asked for, so a new size of the map's own area frames it again, clear of the card and the sheet.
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
  // planning#353: room in the frame, not only a sized element. The line is fitted only once the frame has room, and
  // until then Google has no camera and draws no tiles: on a phone a full sheet leaves the map 64 px tall and the frame
  // none, and the live site gave the base map up during a search longer than the watchdog.
  const hasRoom = (): boolean => {
    const padding = framePadding(element);
    const box = element.getBoundingClientRect();
    return (
      box.width - padding.left - padding.right > 0 && box.height - padding.top - padding.bottom > 0
    );
  };
  // Only a window that began with room in the frame can give the map up. A window that began with none is followed
  // by a fresh one, so a map that gains its room late (a phone turned upright, a sheet let down) still gets the whole
  // budget.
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
  // `fitBounds` "may cause a smooth animation" (Maps JavaScript reference "Map", read 2026-12-14, planning#230).
  // Under reduced motion the camera moves at once (`moveCamera`) to the fit worked out on the projection: the largest
  // whole zoom at which the line fits the frame, the line centred in it. Div pixels scale by 2 per zoom level.
  // `setZoom`'s entry says nothing on animation, so the zoom keys keep it.
  const fitTo = (points: readonly Coordinate[], room: FrameRoom = { x: 0, y: 0 }): void => {
    const box = element.getBoundingClientRect();
    const padding = withRoom(framePadding(element), room, box);
    // planning#347: a frame with no room waits, and the fit runs when a resize leaves room. On a phone the map is made
    // while a full sheet covers it, and the Maps stub recorded that first fit with no room; a map with no size yet has
    // none either. Live QA then saw the map centred about 5 degrees north of the line until Show whole line; how Google
    // fits with no room was observed there, not reproduced.
    if (!hasRoom()) {
      pending = { points, room };
      return;
    }
    pending = null;
    // The projection exists once the marks are on the map (`pane`). The new map's first fit comes before that, and has
    // no earlier view to animate from. Whenever the camera cannot be worked out, the fit is `fitBounds`, as without
    // reduced motion, so Show whole line never does nothing.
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
    // shortcut: the projection takes a `google.maps.Point`, which lives in the `core` library the app does not load
    // (loading it would change the ADR-0009 library set), so the fit and the pan move a point Google returned. This
    // relies on Google returning a fresh Point per call, as the unit tests' fake does; upgrade to `new Point` if Google
    // documents otherwise.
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
  // The map and its frame (the padding) both change size with the sheet and the window. A sheet drag resizes the frame
  // on every move and the map only once it rests (`--sheet-rest`), so a framed route follows the map's size alone.
  const resized = new ResizeObserver((entries) => {
    if (pending !== null) fitTo(pending.points, pending.room);
    else if (framed !== null && entries.some(({ target }) => target === element))
      fitTo(framed.points, framed.room);
  });
  const setTheme = (next: MapTheme): void => {
    if (next === shown) return;
    // The tokens already show `next` (the theme attribute or the OS preference changed first).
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
        // Google animates a pan shorter than the map (`panBy`, Context7-verified, Maps JavaScript reference "Map").
        // Under reduced motion the camera moves at once (`moveCamera`, "without animation"), to the centre the same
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
        // shortcut: moves the fresh point Google returned (see `fit`).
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
