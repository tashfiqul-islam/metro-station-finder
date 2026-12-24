import { baselineDataset, DHAKA_AREA } from "@metro/core";
import { afterEach, expect, test, vi } from "vitest";

import { TILES_WATCHDOG_MS, createBaseMap } from "./base-map";
import type { BaseMapOptions, MapsLibrary } from "./base-map";
import type { BaseMap } from "./context";
import { MAP_STYLE_RULES, MissingMapToken } from "./map-style";
import type { MapStyleRule } from "./map-style";

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value;
}

/** The line the caller passes (planning#265): the adapter holds no station data. */
const LINE = baselineDataset.stations.map((station) => station.coordinate);

/** Token values per theme: synthetic colours, the dark ones differ from the light ones. */
const tokenNames: string[] = [
  ...new Set(
    MAP_STYLE_RULES.flatMap(([, , stylers]) =>
      stylers.flatMap((styler) => ("token" in styler ? [styler.token] : [])),
    ),
  ),
];
const colourOf = (name: string, dark: boolean): string =>
  `#${dark ? "d" : "a"}${String(tokenNames.indexOf(name)).padStart(5, "0")}`;

function tokens() {
  const state = { dark: false };
  const read = (name: string): string =>
    tokenNames.includes(name) ? colourOf(name, state.dark) : "";
  return { state, read };
}

/** A div pixel like Google's `Point`: `equals` on the prototype, so a point compares by its x and y. */
class FakePoint {
  x: number;
  y: number;
  constructor(x: number, y: number) {
    this.x = x;
    this.y = y;
  }
  equals(other: FakePoint | null): boolean {
    return other !== null && other.x === this.x && other.y === this.y;
  }
}

/** A fake `maps` library recording every map made, its options, `setOptions` calls and its event listeners. */
function fakeLibrary(
  options: {
    throws?: boolean;
    blank?: boolean;
    pixelsPerDegree?: number;
    /** The projection gives no pixel, or no coordinate back. */
    noPixel?: boolean;
    noCoordinate?: boolean;
  } = {},
) {
  const made: { options: BaseMapOptions; setOptions: { styles: MapStyleRule[] }[] }[] = [];
  const idle: (() => void)[] = [];
  const tiles: (() => void)[] = [];
  const fitBounds = vi.fn<(bounds: unknown, padding: unknown) => void>();
  const panBy = vi.fn<(x: number, y: number) => void>();
  const setZoom = vi.fn<(zoom: number) => void>();
  const moveCamera =
    vi.fn<(camera: { center?: { lat: number; lng: number }; zoom?: number }) => void>();
  const removed = vi.fn<() => void>();
  let zoom: number | undefined;
  class FakeMap {
    readonly record: (typeof made)[number];
    constructor(_element: HTMLElement, given: BaseMapOptions) {
      if (options.throws === true) throw new Error("secret key=abc");
      this.record = { options: given, setOptions: [] };
      made.push(this.record);
    }
    setOptions(given: { styles: MapStyleRule[] }): void {
      this.record.setOptions.push(given);
    }
    fitBounds(bounds: unknown, padding: unknown): void {
      fitBounds(bounds, padding);
      if (options.blank !== true) zoom = 12;
    }
    panBy(x: number, y: number): void {
      panBy(x, y);
    }
    getCenter() {
      return options.blank === true ? undefined : { lat: () => 1, lng: () => 2 };
    }
    /** Recorded with a plain centre (the adapter hands Google the projection's LatLng). */
    moveCamera({
      center,
      zoom: level,
    }: {
      center?: { lat(): number; lng(): number };
      zoom?: number;
    }): void {
      moveCamera({
        ...(center === undefined ? {} : { center: { lat: center.lat(), lng: center.lng() } }),
        ...(level === undefined ? {} : { zoom: level }),
      });
    }
    getZoom(): number | undefined {
      return zoom;
    }
    setZoom(value: number): void {
      setZoom(value);
    }
    addListener(event: string, handler: () => void) {
      if (event === "idle") idle.push(handler);
      if (event === "tilesloaded") tiles.push(handler);
      return { remove: removed };
    }
  }
  const overlays: { map: FakeMap | null; draw?: () => void }[] = [];
  const pane = document.createElement("div");
  class FakeOverlay {
    map: FakeMap | null = null;
    constructor() {
      overlays.push(this);
    }
    /** Like Google: adding to a map calls `onAdd`, removing calls `onRemove`. */
    setMap(map: FakeMap | null): void {
      this.map = map;
      const hook: unknown = Reflect.get(this, map === null ? "onRemove" : "onAdd");
      if (typeof hook === "function") Reflect.apply(hook, this, []);
    }
    getPanes() {
      return options.blank === true || this.map === null ? null : { overlayLayer: pane };
    }
    getProjection() {
      if (options.blank === true) return null;
      const k = options.pixelsPerDegree;
      // Screen-like at zoom 12 when asked: north is up. Otherwise one pixel per degree, x = lng and y = lat. Each call
      // returns a fresh point, as the adapter assumes of Google.
      if (k !== undefined)
        return {
          fromLatLngToDivPixel: ({ lat, lng }: { lat: number; lng: number }) =>
            options.noPixel === true ? null : new FakePoint(lng * k, -lat * k),
          fromDivPixelToLatLng: ({ x, y }: { x: number; y: number }) =>
            options.noCoordinate === true ? null : { lat: () => -y / k, lng: () => x / k },
        };
      return {
        fromLatLngToDivPixel: ({ lat, lng }: { lat: number; lng: number }) =>
          new FakePoint(lng, lat),
        fromDivPixelToLatLng: ({ x, y }: { x: number; y: number }) => ({
          lat: () => y,
          lng: () => x,
        }),
      };
    }
  }
  const library: MapsLibrary<FakeMap> = { Map: FakeMap, OverlayView: FakeOverlay };
  return {
    library,
    made,
    idle,
    tiles,
    overlays,
    fitBounds,
    panBy,
    setZoom,
    moveCamera,
    removed,
    pane,
  };
}

const element = (): HTMLElement => document.createElement("div");

/** An element laid out with a size, as the shell's `.gmap` is once its styles apply. */
const sized = (): HTMLElement => {
  const host = element();
  host.getBoundingClientRect = () => DOMRect.fromRect({ width: 800, height: 600 });
  return host;
};

/** The provider's refuse path, for tests that do not look at it. */
const noFail = vi.fn<() => void>();

/** Reduced motion asked for. */
const still = (): boolean => true;
/** No preference: Google may animate. */
const moving = (): boolean => false;

const withoutLandBuilt = (name: string): string =>
  name === "--color-map-land-built" ? "" : tokens().read(name);

test("planning#197 AC2 the map is the Map class with the shown theme's styles and scheme, raster and no map ID", () => {
  const { read } = tokens();
  const fake = fakeLibrary();
  const map = createBaseMap(
    fake.library,
    sized(),
    "light",
    vi.fn<() => void>(),
    read,
    noFail,
    LINE,
  );
  expect(map).not.toBeNull();
  expect(fake.made).toHaveLength(1);
  const options = fake.made[0]?.options;
  const { styles: _styles, ...rest } = options ?? { styles: [] };
  expect(rest).toEqual({
    colorScheme: "LIGHT",
    backgroundColor: colourOf("--color-map-bg", false),
    disableDefaultUI: true,
    clickableIcons: false,
    keyboardShortcuts: false,
    gestureHandling: "greedy",
    minZoom: 10,
    maxZoom: 18,
    // planning#358: the Dhaka area with a 0.05 degree margin, relaxed bounds.
    restriction: {
      latLngBounds: {
        north: DHAKA_AREA.north + 0.05,
        south: DHAKA_AREA.south - 0.05,
        east: DHAKA_AREA.east + 0.05,
        west: DHAKA_AREA.west - 0.05,
      },
      strictBounds: false,
    },
  });
  expect(options).not.toHaveProperty("mapId");
  expect(options?.styles).toHaveLength(28);
  expect(options?.styles[0]?.stylers).toEqual([{ color: colourOf("--color-map-bg", false) }]);
  // The whole line is fitted at once.
  expect(fake.fitBounds).toHaveBeenCalledTimes(1);
});

test("planning#197 AC2 the dark map is made with the dark scheme and the dark token values", () => {
  const { state, read } = tokens();
  state.dark = true;
  const fake = fakeLibrary();
  createBaseMap(fake.library, element(), "dark", vi.fn<() => void>(), read, noFail, LINE);
  expect(fake.made[0]?.options.colorScheme).toBe("DARK");
  expect(fake.made[0]?.options.styles[0]?.stylers).toEqual([
    { color: colourOf("--color-map-bg", true) },
  ]);
});

test("planning#241 ready is reported once, only after Google's first tilesloaded, never on idle alone", () => {
  const fake = fakeLibrary();
  const ready = vi.fn<() => void>();
  const fail = vi.fn<() => void>();
  createBaseMap(fake.library, sized(), "light", ready, tokens().read, fail, LINE);
  // Google is idle, but no tile has loaded (an ad blocker, a network failure): not ready.
  for (const handler of fake.idle) handler();
  expect(ready).not.toHaveBeenCalled();
  for (const handler of fake.tiles) handler();
  for (const handler of fake.tiles) handler();
  expect(ready).toHaveBeenCalledTimes(1);
  expect(fail).not.toHaveBeenCalled();
});

test("planning#241 a map with no tiles within the watchdog fails once; tiles in time stop the watchdog", () => {
  vi.useFakeTimers();
  try {
    const fake = fakeLibrary();
    const ready = vi.fn<() => void>();
    const fail = vi.fn<() => void>();
    createBaseMap(fake.library, sized(), "light", ready, tokens().read, fail, LINE);
    for (const handler of fake.idle) handler();
    vi.advanceTimersByTime(TILES_WATCHDOG_MS - 1);
    expect(fail).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fail).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(TILES_WATCHDOG_MS * 2);
    expect(fail).toHaveBeenCalledTimes(1);
    expect(ready).not.toHaveBeenCalled();
    const loaded = fakeLibrary();
    const failLoaded = vi.fn<() => void>();
    createBaseMap(
      loaded.library,
      sized(),
      "light",
      vi.fn<() => void>(),
      tokens().read,
      failLoaded,
      LINE,
    );
    for (const handler of loaded.tiles) handler();
    vi.advanceTimersByTime(TILES_WATCHDOG_MS * 2);
    expect(failLoaded).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

test("planning#241 the watchdog waits while the element has no size (a short viewport), then gives a full window", () => {
  vi.useFakeTimers();
  try {
    const fake = fakeLibrary();
    const fail = vi.fn<() => void>();
    const host = element();
    let height = 0;
    host.getBoundingClientRect = () => DOMRect.fromRect({ width: 390, height });
    createBaseMap(fake.library, host, "light", vi.fn<() => void>(), tokens().read, fail, LINE);
    vi.advanceTimersByTime(TILES_WATCHDOG_MS * 3);
    expect(fail).not.toHaveBeenCalled();
    height = 500;
    // The size is read when the next window starts; that window is the first that counts.
    vi.advanceTimersByTime(TILES_WATCHDOG_MS);
    expect(fail).not.toHaveBeenCalled();
    vi.advanceTimersByTime(TILES_WATCHDOG_MS);
    expect(fail).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

test("planning#241 a map that gains its size late gets a full window: size at 19 s, tiles at 25 s, it stays", () => {
  vi.useFakeTimers();
  try {
    const fake = fakeLibrary();
    const ready = vi.fn<() => void>();
    const fail = vi.fn<() => void>();
    const host = element();
    let height = 0;
    host.getBoundingClientRect = () => DOMRect.fromRect({ width: 390, height });
    createBaseMap(fake.library, host, "light", ready, tokens().read, fail, LINE);
    // A phone turned from landscape to portrait: the map gains its size 1 s before the first window ends.
    vi.advanceTimersByTime(19_000);
    height = 500;
    vi.advanceTimersByTime(6000);
    for (const handler of fake.tiles) handler();
    expect(fail).not.toHaveBeenCalled();
    expect(ready).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

test("planning#241 the watchdog stops when the last handle is let go, and a re-attached handle is told", () => {
  vi.useFakeTimers();
  try {
    const fake = fakeLibrary();
    const host = sized();
    const first = vi.fn<() => void>();
    createBaseMap(
      fake.library,
      host,
      "light",
      vi.fn<() => void>(),
      tokens().read,
      first,
      LINE,
    )?.destroy();
    vi.advanceTimersByTime(TILES_WATCHDOG_MS * 2);
    expect(first).not.toHaveBeenCalled();
    const second = vi.fn<() => void>();
    createBaseMap(fake.library, host, "light", vi.fn<() => void>(), tokens().read, second, LINE);
    vi.advanceTimersByTime(TILES_WATCHDOG_MS);
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    expect(fake.made).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});

test("planning#197 AC4 a theme switch calls setOptions once with exactly the re-read styles and makes no new map", () => {
  const { state, read } = tokens();
  const fake = fakeLibrary();
  const map = createBaseMap(
    fake.library,
    element(),
    "light",
    vi.fn<() => void>(),
    read,
    noFail,
    LINE,
  );
  state.dark = true;
  map?.setTheme("dark");
  map?.setTheme("dark");
  expect(fake.made).toHaveLength(1);
  const calls = fake.made[0]?.setOptions ?? [];
  expect(calls).toHaveLength(1);
  expect(Object.keys(calls[0] ?? {})).toEqual(["styles"]);
  expect(calls[0]?.styles[0]?.stylers).toEqual([{ color: colourOf("--color-map-bg", true) }]);
  state.dark = false;
  map?.setTheme("light");
  expect(calls).toHaveLength(2);
  expect(calls[1]?.styles[0]?.stylers).toEqual([{ color: colourOf("--color-map-bg", false) }]);
  expect(fake.made).toHaveLength(1);
});

test("planning#197 a missing token throws before any map is made (a visible failure, never a default colour)", () => {
  const fake = fakeLibrary();
  expect(() =>
    createBaseMap(
      fake.library,
      element(),
      "light",
      vi.fn<() => void>(),
      withoutLandBuilt,
      noFail,
      LINE,
    ),
  ).toThrow(MissingMapToken);
  expect(fake.made).toHaveLength(0);
});

test("planning#197 AC6 a Map constructor that throws gives null and drops the cause", () => {
  const fake = fakeLibrary({ throws: true });
  expect(
    createBaseMap(
      fake.library,
      element(),
      "light",
      vi.fn<() => void>(),
      tokens().read,
      noFail,
      LINE,
    ),
  ).toBeNull();
});

test("planning#197 the marks layer gives its pane, reports each draw, places in pane pixels and is detached on destroy", () => {
  const fake = fakeLibrary();
  const host = element();
  const map = createBaseMap(
    fake.library,
    host,
    "light",
    vi.fn<() => void>(),
    tokens().read,
    noFail,
    LINE,
  );
  const overlay = fake.overlays[0];
  expect(overlay?.map).not.toBeNull();
  const listener = vi.fn<() => void>();
  const stop = map?.subscribe(listener);
  overlay?.draw?.();
  expect(listener).toHaveBeenCalledTimes(1);
  expect(map?.place({ lat: 1.5, lng: 2.5 })).toEqual({ x: 2.5, y: 1.5 });
  expect(map?.pane()).toBe(fake.pane);
  stop?.();
  map?.destroy();
  map?.destroy();
  expect(overlay?.map).toBeNull();
  expect(map?.pane()).toBeNull();
});

test("planning#197 AC8 the camera keys reach Google: pan by pixels, zoom one level within 10 to 18, fit the line", () => {
  const fake = fakeLibrary();
  const map = createBaseMap(
    fake.library,
    sized(),
    "light",
    vi.fn<() => void>(),
    tokens().read,
    noFail,
    LINE,
    moving,
  );
  map?.panBy(60, 0);
  expect(fake.panBy).toHaveBeenCalledWith(60, 0);
  map?.zoomBy(1);
  expect(fake.setZoom).toHaveBeenLastCalledWith(13);
  expect(map?.zoom()).toBe(12);
  map?.fit();
  expect(fake.fitBounds).toHaveBeenCalledTimes(2);
  expect(fake.moveCamera).not.toHaveBeenCalled();
});

test("planning#197 before Google has a zoom or a projection, nothing is projected and the zoom keys do nothing", () => {
  const fake = fakeLibrary({ blank: true });
  const map = createBaseMap(
    fake.library,
    element(),
    "light",
    vi.fn<() => void>(),
    tokens().read,
    noFail,
    LINE,
  );
  expect(map?.zoom()).toBeNull();
  expect(map?.place({ lat: 1, lng: 2 })).toBeNull();
  expect(map?.pane()).toBeNull();
  map?.zoomBy(1);
  expect(fake.setZoom).not.toHaveBeenCalled();
});

test("planning#197 the zoom keys stay within the handoff's 10 to 18", () => {
  const fake = fakeLibrary();
  const map = createBaseMap(
    fake.library,
    sized(),
    "light",
    vi.fn<() => void>(),
    tokens().read,
    noFail,
    LINE,
  );
  map?.zoomBy(10);
  expect(fake.setZoom).toHaveBeenLastCalledWith(18);
  map?.zoomBy(-10);
  expect(fake.setZoom).toHaveBeenLastCalledWith(10);
});

const boxOf = (left: number, top: number, right: number, bottom: number) => () =>
  DOMRect.fromRect({ x: left, y: top, width: right - left, height: bottom - top });

test("planning#197 the camera padding is the frame (the map element's parent) inside the map element", () => {
  const fake = fakeLibrary();
  const frame = element();
  const host = element();
  frame.append(host);
  host.getBoundingClientRect = boxOf(0, 0, 1280, 800);
  frame.getBoundingClientRect = boxOf(396, 84, 1204, 780);
  createBaseMap(fake.library, host, "light", vi.fn<() => void>(), tokens().read, noFail, LINE);
  expect(fake.fitBounds.mock.calls[0]?.[1]).toEqual({ top: 84, right: 76, bottom: 20, left: 396 });
});

test("planning#197 a second call for the same element re-attaches its map: one Map, ready again, the new theme applied", async () => {
  const { state, read } = tokens();
  const fake = fakeLibrary();
  const host = sized();
  const first = createBaseMap(fake.library, host, "light", vi.fn<() => void>(), read, noFail, LINE);
  for (const handler of fake.tiles) handler();
  first?.destroy();
  state.dark = true;
  const ready = vi.fn<() => void>();
  const second = createBaseMap(fake.library, host, "dark", ready, read, noFail, LINE);
  expect(fake.made).toHaveLength(1);
  expect(fake.overlays[0]?.map).not.toBeNull();
  expect(fake.made[0]?.setOptions).toHaveLength(1);
  // Google had already loaded its tiles: ready is told at once, after the call returns.
  expect(ready).not.toHaveBeenCalled();
  await Promise.resolve();
  expect(ready).toHaveBeenCalledTimes(1);
  second?.destroy();
  // A handle let go before Google loaded its tiles is never told.
  const late = vi.fn<() => void>();
  const other = sized();
  const third = createBaseMap(fake.library, other, "light", late, read, noFail, LINE);
  third?.destroy();
  for (const handler of fake.tiles) handler();
  expect(late).not.toHaveBeenCalled();
  expect(fake.made).toHaveLength(2);
});

test("planning#197 under reduced motion a pan moves the camera at once, the same pixels away, never animated", () => {
  const fake = fakeLibrary();
  const map = createBaseMap(
    fake.library,
    element(),
    "light",
    vi.fn<() => void>(),
    tokens().read,
    noFail,
    LINE,
    still,
  );
  // The fake projection is one pixel per degree (x = lng, y = lat), and the centre is (1, 2).
  map?.panBy(60, -30);
  expect(fake.panBy).not.toHaveBeenCalled();
  expect(fake.moveCamera).toHaveBeenCalledTimes(1);
  const centre = fake.moveCamera.mock.calls[0]?.[0].center;
  expect(centre?.lat).toBeCloseTo(-29, 6);
  expect(centre?.lng).toBeCloseTo(62, 6);
});

test("planning#197 under reduced motion and before Google has a centre or projection, a pan does nothing", () => {
  const fake = fakeLibrary({ blank: true });
  const map = createBaseMap(
    fake.library,
    element(),
    "light",
    vi.fn<() => void>(),
    tokens().read,
    noFail,
    LINE,
    still,
  );
  map?.panBy(60, 0);
  expect(fake.panBy).not.toHaveBeenCalled();
  expect(fake.moveCamera).not.toHaveBeenCalled();
});

test("planning#230 under reduced motion Show whole line moves the camera at once, to the fit fitBounds would reach", () => {
  const fake = fakeLibrary({ pixelsPerDegree: 5000 });
  const frame = element();
  const host = element();
  frame.append(host);
  host.getBoundingClientRect = boxOf(0, 0, 1280, 800);
  frame.getBoundingClientRect = boxOf(396, 84, 1204, 780);
  const map = createBaseMap(
    fake.library,
    host,
    "light",
    vi.fn<() => void>(),
    tokens().read,
    noFail,
    LINE,
    still,
  );
  // The new map's first fit has no earlier view to animate from: fitBounds, which gives zoom 12 here.
  expect(fake.fitBounds).toHaveBeenCalledTimes(1);
  map?.fit();
  expect(fake.fitBounds).toHaveBeenCalledTimes(1);
  expect(fake.moveCamera).toHaveBeenCalledTimes(1);
  const camera = fake.moveCamera.mock.calls[0]?.[0];
  const zoom = camera?.zoom ?? Number.NaN;
  const centre = camera?.center ?? { lat: Number.NaN, lng: Number.NaN };
  expect(Number.isInteger(zoom)).toBe(true);
  expect(zoom).toBeGreaterThan(10);
  expect(zoom).toBeLessThan(18);
  // Each station on screen at the new camera: the map's centre is the element's (640, 400); pixels double per level.
  const onScreen = (level: number) =>
    baselineDataset.stations.map(({ coordinate }) => ({
      x: 640 + (coordinate.lng - centre.lng) * 5000 * 2 ** (level - 12),
      y: 400 - (coordinate.lat - centre.lat) * 5000 * 2 ** (level - 12),
    }));
  const inFrame = (level: number) =>
    onScreen(level).every(
      ({ x, y }) => x >= 396 - 1e-6 && x <= 1204 + 1e-6 && y >= 84 - 1e-6 && y <= 780 + 1e-6,
    );
  expect(inFrame(zoom)).toBe(true);
  // The largest whole zoom that fits, as fitBounds picks.
  expect(inFrame(zoom + 1)).toBe(false);
  // The line is centred in the frame.
  const xs = onScreen(zoom).map((point) => point.x);
  const ys = onScreen(zoom).map((point) => point.y);
  expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo((396 + 1204) / 2, 6);
  expect((Math.min(...ys) + Math.max(...ys)) / 2).toBeCloseTo((84 + 780) / 2, 6);
});

test("planning#230 under reduced motion and before Google has a projection, a fit falls back to fitBounds", () => {
  const fake = fakeLibrary({ blank: true });
  const map = createBaseMap(
    fake.library,
    sized(),
    "light",
    vi.fn<() => void>(),
    tokens().read,
    noFail,
    LINE,
    still,
  );
  map?.fit();
  expect(fake.fitBounds).toHaveBeenCalledTimes(2);
  expect(fake.moveCamera).not.toHaveBeenCalled();
});

test("planning#230 under reduced motion, when the projection gives no pixel or no coordinate, a fit falls back to fitBounds", () => {
  for (const missing of [{ noPixel: true }, { noCoordinate: true }]) {
    const fake = fakeLibrary({ pixelsPerDegree: 5000, ...missing });
    const host = element();
    host.getBoundingClientRect = boxOf(0, 0, 1280, 800);
    const map = createBaseMap(
      fake.library,
      host,
      "light",
      vi.fn<() => void>(),
      tokens().read,
      noFail,
      LINE,
      still,
    );
    map?.fit();
    // Show whole line never does nothing: it fits as without reduced motion.
    expect(fake.fitBounds, JSON.stringify(missing)).toHaveBeenCalledTimes(2);
    expect(fake.moveCamera, JSON.stringify(missing)).not.toHaveBeenCalled();
  }
});

test("planning#230 under reduced motion the fit's zoom stays within the handoff's 10 to 18", () => {
  // At 1 px a degree the line is a dot (it would fit far past 18); at 10,000,000 it is far wider than the map.
  for (const [pixelsPerDegree, zoom] of [
    [1, 18],
    [10_000_000, 10],
  ] as const) {
    const fake = fakeLibrary({ pixelsPerDegree });
    const host = element();
    host.getBoundingClientRect = boxOf(0, 0, 1280, 800);
    const map = createBaseMap(
      fake.library,
      host,
      "light",
      vi.fn<() => void>(),
      tokens().read,
      noFail,
      LINE,
      still,
    );
    map?.fit();
    expect(fake.moveCamera.mock.calls[0]?.[0].zoom).toBe(zoom);
  }
});

/** A walk's ends and path (planning#345): synthetic points, never a real street. */
const WALK = [
  { lat: 23.8, lng: 90.4 },
  { lat: 23.81, lng: 90.41 },
  { lat: 23.75, lng: 90.39 },
];

test("planning#345 a walk is framed with fitBounds on its own extent and the frame's padding, the line untouched", () => {
  const fake = fakeLibrary();
  const frame = element();
  const host = element();
  frame.append(host);
  host.getBoundingClientRect = boxOf(0, 0, 1280, 800);
  frame.getBoundingClientRect = boxOf(396, 84, 1204, 780);
  const map = createBaseMap(
    fake.library,
    host,
    "light",
    vi.fn<() => void>(),
    tokens().read,
    noFail,
    LINE,
    moving,
  );
  map?.frame(WALK);
  expect(fake.fitBounds).toHaveBeenLastCalledWith(
    { north: 23.81, south: 23.75, east: 90.41, west: 90.39 },
    { top: 84, right: 76, bottom: 20, left: 396 },
  );
  expect(fake.moveCamera).not.toHaveBeenCalled();
  // Show whole line still fits the line, not the walk.
  map?.fit();
  expect(fake.fitBounds).toHaveBeenLastCalledWith(
    expect.objectContaining({ north: Math.max(...LINE.map((point) => point.lat)) }),
    expect.anything(),
  );
});

test("planning#345 under reduced motion a walk is framed at once: the largest whole zoom that holds it, centred", () => {
  const fake = fakeLibrary({ pixelsPerDegree: 5000 });
  const frame = element();
  const host = element();
  frame.append(host);
  host.getBoundingClientRect = boxOf(0, 0, 1280, 800);
  frame.getBoundingClientRect = boxOf(396, 84, 1204, 780);
  const map = createBaseMap(
    fake.library,
    host,
    "light",
    vi.fn<() => void>(),
    tokens().read,
    noFail,
    LINE,
    still,
  );
  map?.frame(WALK);
  expect(fake.fitBounds).toHaveBeenCalledTimes(1);
  const camera = fake.moveCamera.mock.lastCall?.[0];
  const zoom = camera?.zoom ?? Number.NaN;
  const centre = camera?.center ?? { lat: Number.NaN, lng: Number.NaN };
  const onScreen = (level: number) =>
    WALK.map(({ lat, lng }) => ({
      x: 640 + (lng - centre.lng) * 5000 * 2 ** (level - 12),
      y: 400 - (lat - centre.lat) * 5000 * 2 ** (level - 12),
    }));
  const inFrame = (level: number) =>
    onScreen(level).every(
      ({ x, y }) => x >= 396 - 1e-6 && x <= 1204 + 1e-6 && y >= 84 - 1e-6 && y <= 780 + 1e-6,
    );
  expect(inFrame(zoom)).toBe(true);
  expect(inFrame(zoom + 1)).toBe(false);
  const xs = onScreen(zoom).map((point) => point.x);
  expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo((396 + 1204) / 2, 6);
});
// A failing test never leaves its stubbed ResizeObserver to the next.
afterEach(() => {
  vi.unstubAllGlobals();
});

/**
 * A ResizeObserver the test drives: `resize()` reports every observed element, as the browser does when the sheet or
 * the window moves, and `resize(only)` that element alone.
 */
function stubResize(): (only?: Element) => void {
  const reports: ((only?: Element) => void)[] = [];
  class Stub {
    readonly targets = new Set<Element>();
    constructor(callback: (entries: readonly { readonly target: Element }[]) => void) {
      reports.push((only) =>
        callback(
          [...this.targets]
            .filter((target) => only === undefined || target === only)
            .map((target) => ({ target })),
        ),
      );
    }
    observe(target: Element): void {
      this.targets.add(target);
    }
    unobserve(): void {}
    disconnect(): void {}
  }
  vi.stubGlobal("ResizeObserver", Stub);
  return (only) => {
    for (const report of reports) report(only);
  };
}

/**
 * A 390 x 844 phone (planning#347): the map ends above the sheet and the frame below the header, 64 px down. A full
 * sheet leaves the map 64 px tall and the frame none; the half sheet leaves a frame 198 px tall.
 */
function phone(): { host: HTMLElement; half: () => void } {
  const frame = element();
  const host = element();
  frame.append(host);
  host.getBoundingClientRect = boxOf(0, 0, 390, 64);
  frame.getBoundingClientRect = boxOf(0, 64, 390, 64);
  return {
    host,
    half: () => {
      host.getBoundingClientRect = boxOf(0, 0, 390, 270);
      frame.getBoundingClientRect = boxOf(0, 64, 390, 262);
    },
  };
}

test("planning#347 a fit with no room in the frame (a full sheet over a phone's map) waits for a resize that leaves room", () => {
  for (const reduced of [moving, still]) {
    const resize = stubResize();
    const fake = fakeLibrary({ pixelsPerDegree: 5000 });
    const { host, half } = phone();
    const map = createBaseMap(
      fake.library,
      host,
      "light",
      vi.fn<() => void>(),
      tokens().read,
      noFail,
      LINE,
      reduced,
    );
    map?.fit();
    resize();
    // Google's fit with padding that fills the map: live QA observed the live map centred about 5 degrees north of the
    // line after one (observed, not reproduced here).
    expect(fake.fitBounds, reduced.name).not.toHaveBeenCalled();
    expect(fake.moveCamera, reduced.name).not.toHaveBeenCalled();
    half();
    resize();
    // The map's first fit has no earlier view to animate from, so it is fitBounds under reduced motion too.
    expect(fake.fitBounds, reduced.name).toHaveBeenCalledTimes(1);
    expect(fake.fitBounds, reduced.name).toHaveBeenLastCalledWith(
      expect.objectContaining({ north: Math.max(...LINE.map((point) => point.lat)) }),
      { top: 64, right: 0, bottom: 8, left: 0 },
    );
    // Fitted once: a later resize leaves the camera alone.
    resize();
    expect(fake.fitBounds, reduced.name).toHaveBeenCalledTimes(1);
    expect(fake.moveCamera, reduced.name).not.toHaveBeenCalled();
  }
});

test("planning#347 a fit with room replaces one still waiting, so a later resize does not move the camera back", () => {
  const resize = stubResize();
  const fake = fakeLibrary();
  const { host, half } = phone();
  const map = createBaseMap(
    fake.library,
    host,
    "light",
    vi.fn<() => void>(),
    tokens().read,
    noFail,
    LINE,
    moving,
  );
  half();
  map?.frame(WALK);
  // A sheet drag resizes the frame alone.
  resize(must(host.parentElement));
  expect(fake.fitBounds).toHaveBeenCalledTimes(1);
  resize();
  expect(fake.fitBounds).toHaveBeenLastCalledWith(
    { north: 23.81, south: 23.75, east: 90.41, west: 90.39 },
    expect.anything(),
  );
});

test("planning#372 a framed route follows the map's own size until the rider or a control moves the camera", () => {
  const moves: readonly ((map: BaseMap, host: HTMLElement) => void)[] = [
    (_map, host) => host.dispatchEvent(new Event("pointerdown", { bubbles: true })),
    (_map, host) => host.dispatchEvent(new Event("wheel", { bubbles: true })),
    (map) => map.zoomBy(1),
    (map) => map.panBy(60, 0),
    (map) => map.fit(),
  ];
  for (const move of moves) {
    const resize = stubResize();
    const fake = fakeLibrary();
    const { host, half } = phone();
    half();
    const map = must(
      createBaseMap(
        fake.library,
        host,
        "light",
        vi.fn<() => void>(),
        tokens().read,
        noFail,
        LINE,
        moving,
      ),
    );
    map.frame(WALK);
    fake.fitBounds.mockClear();
    resize();
    expect(fake.fitBounds).toHaveBeenCalledTimes(1);
    expect(map.framed()).toBe(true);
    move(map, host);
    expect(map.framed()).toBe(false);
    fake.fitBounds.mockClear();
    resize();
    expect(fake.fitBounds).not.toHaveBeenCalled();
  }
});

test("planning#372 a framed route keeps its room on each side, except on an axis too short to spare it", () => {
  const fake = fakeLibrary();
  const { host, half } = phone();
  half();
  const map = createBaseMap(
    fake.library,
    host,
    "light",
    vi.fn<() => void>(),
    tokens().read,
    noFail,
    LINE,
    moving,
  );
  // The frame is 390 by 198 px: 64 px fit on each side, and 40 px above and below; 60 px do not.
  map?.frame(WALK, { x: 64, y: 40 });
  expect(fake.fitBounds).toHaveBeenLastCalledWith(expect.anything(), {
    top: 104,
    right: 64,
    bottom: 48,
    left: 64,
  });
  map?.frame(WALK, { x: 64, y: 60 });
  expect(fake.fitBounds).toHaveBeenLastCalledWith(expect.anything(), {
    top: 64,
    right: 64,
    bottom: 8,
    left: 64,
  });
});

test("planning#353 the watchdog waits while a full sheet leaves the frame no room (a long phone search), then gives a full window", () => {
  vi.useFakeTimers();
  try {
    const resize = stubResize();
    const fake = fakeLibrary();
    const ready = vi.fn<() => void>();
    const fail = vi.fn<() => void>();
    const { host, half } = phone();
    createBaseMap(fake.library, host, "light", ready, tokens().read, fail, LINE);
    // The map is 64 px tall above the full sheet, but the frame has no room: no camera, so Google draws no tiles.
    // The live site gave the base map up here, and a station picked after 45 s showed only the schematic.
    vi.advanceTimersByTime(TILES_WATCHDOG_MS * 3);
    expect(fail).not.toHaveBeenCalled();
    half();
    resize();
    vi.advanceTimersByTime(TILES_WATCHDOG_MS);
    for (const handler of fake.tiles) handler();
    expect(fail).not.toHaveBeenCalled();
    expect(ready).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

test("planning#353 once the frame has room, a map with no tiles is still given up after a full window", () => {
  vi.useFakeTimers();
  try {
    const resize = stubResize();
    const fake = fakeLibrary();
    const fail = vi.fn<() => void>();
    const { host, half } = phone();
    createBaseMap(fake.library, host, "light", vi.fn<() => void>(), tokens().read, fail, LINE);
    vi.advanceTimersByTime(TILES_WATCHDOG_MS);
    half();
    resize();
    // The window that began with no room ends and the next, the first that counts, starts with room.
    vi.advanceTimersByTime(TILES_WATCHDOG_MS);
    expect(fail).not.toHaveBeenCalled();
    vi.advanceTimersByTime(TILES_WATCHDOG_MS);
    expect(fail).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

test("planning#347 a map with no size yet fits nothing until it has one", () => {
  const resize = stubResize();
  const fake = fakeLibrary();
  const host = element();
  createBaseMap(fake.library, host, "light", vi.fn<() => void>(), tokens().read, noFail, LINE);
  resize();
  expect(fake.fitBounds).not.toHaveBeenCalled();
  host.getBoundingClientRect = boxOf(0, 0, 1280, 800);
  resize();
  expect(fake.fitBounds).toHaveBeenCalledTimes(1);
});
