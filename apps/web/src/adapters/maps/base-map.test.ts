import { expect, test, vi } from "vitest";

import { createBaseMap } from "./base-map";
import type { BaseMapOptions, MapsLibrary } from "./base-map";
import { MAP_STYLE_RULES, MissingMapToken } from "./map-style";
import type { MapStyleRule } from "./map-style";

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

/** A fake `maps` library recording every map made, its options, `setOptions` calls and the idle listener. */
function fakeLibrary(options: { throws?: boolean; blank?: boolean } = {}) {
  const made: { options: BaseMapOptions; setOptions: { styles: MapStyleRule[] }[] }[] = [];
  const idle: (() => void)[] = [];
  const fitBounds = vi.fn<(bounds: unknown, padding: unknown) => void>();
  const panBy = vi.fn<(x: number, y: number) => void>();
  const setZoom = vi.fn<(zoom: number) => void>();
  const moveCamera = vi.fn<(camera: { center: { lat: number; lng: number } }) => void>();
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
    moveCamera(camera: { center: { lat: number; lng: number } }): void {
      moveCamera(camera);
    }
    getZoom(): number | undefined {
      return zoom;
    }
    setZoom(value: number): void {
      setZoom(value);
    }
    addListener(event: string, handler: () => void) {
      if (event === "idle") idle.push(handler);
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
      return {
        fromLatLngToDivPixel: ({ lat, lng }: { lat: number; lng: number }) => ({
          x: lng,
          y: lat,
        }),
      };
    }
  }
  const library: MapsLibrary<FakeMap> = { Map: FakeMap, OverlayView: FakeOverlay };
  return { library, made, idle, overlays, fitBounds, panBy, setZoom, moveCamera, removed, pane };
}

const element = (): HTMLElement => document.createElement("div");

/** Reduced motion asked for. */
const still = (): boolean => true;
/** No preference: Google may animate. */
const moving = (): boolean => false;

const withoutLandBuilt = (name: string): string =>
  name === "--color-map-land-built" ? "" : tokens().read(name);

test("planning#197 AC2 the map is the Map class with the shown theme's styles and scheme, raster and no map ID", () => {
  const { read } = tokens();
  const fake = fakeLibrary();
  const map = createBaseMap(fake.library, element(), "light", vi.fn<() => void>(), read);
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
  createBaseMap(fake.library, element(), "dark", vi.fn<() => void>(), read);
  expect(fake.made[0]?.options.colorScheme).toBe("DARK");
  expect(fake.made[0]?.options.styles[0]?.stylers).toEqual([
    { color: colourOf("--color-map-bg", true) },
  ]);
});

test("planning#197 AC2 ready is reported once, only after Google's first idle", () => {
  const fake = fakeLibrary();
  const ready = vi.fn<() => void>();
  createBaseMap(fake.library, element(), "light", ready, tokens().read);
  expect(ready).not.toHaveBeenCalled();
  for (const handler of fake.idle) handler();
  for (const handler of fake.idle) handler();
  expect(ready).toHaveBeenCalledTimes(1);
});

test("planning#197 AC4 a theme switch calls setOptions once with exactly the re-read styles and makes no new map", () => {
  const { state, read } = tokens();
  const fake = fakeLibrary();
  const map = createBaseMap(fake.library, element(), "light", vi.fn<() => void>(), read);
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
    createBaseMap(fake.library, element(), "light", vi.fn<() => void>(), withoutLandBuilt),
  ).toThrow(MissingMapToken);
  expect(fake.made).toHaveLength(0);
});

test("planning#197 AC6 a Map constructor that throws gives null and drops the cause", () => {
  const fake = fakeLibrary({ throws: true });
  expect(
    createBaseMap(fake.library, element(), "light", vi.fn<() => void>(), tokens().read),
  ).toBeNull();
});

test("planning#197 the marks layer gives its pane, reports each draw, places in pane pixels and is detached on destroy", () => {
  const fake = fakeLibrary();
  const host = element();
  const map = createBaseMap(fake.library, host, "light", vi.fn<() => void>(), tokens().read);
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
    element(),
    "light",
    vi.fn<() => void>(),
    tokens().read,
    moving,
  );
  map?.panBy(60, 0);
  expect(fake.panBy).toHaveBeenCalledWith(60, 0);
  map?.zoomBy(1);
  expect(fake.setZoom).toHaveBeenLastCalledWith(13);
  expect(map?.zoom()).toBe(12);
  map?.fit();
  expect(fake.fitBounds).toHaveBeenCalledTimes(2);
});

test("planning#197 before Google has a zoom or a projection, nothing is projected and the zoom keys do nothing", () => {
  const fake = fakeLibrary({ blank: true });
  const map = createBaseMap(fake.library, element(), "light", vi.fn<() => void>(), tokens().read);
  expect(map?.zoom()).toBeNull();
  expect(map?.place({ lat: 1, lng: 2 })).toBeNull();
  expect(map?.pane()).toBeNull();
  map?.zoomBy(1);
  expect(fake.setZoom).not.toHaveBeenCalled();
});

test("planning#197 the zoom keys stay within the handoff's 10 to 18", () => {
  const fake = fakeLibrary();
  const map = createBaseMap(fake.library, element(), "light", vi.fn<() => void>(), tokens().read);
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
  createBaseMap(fake.library, host, "light", vi.fn<() => void>(), tokens().read);
  expect(fake.fitBounds.mock.calls[0]?.[1]).toEqual({ top: 84, right: 76, bottom: 20, left: 396 });
});

test("planning#197 a second call for the same element re-attaches its map: one Map, ready again, the new theme applied", async () => {
  const { state, read } = tokens();
  const fake = fakeLibrary();
  const host = element();
  const first = createBaseMap(fake.library, host, "light", vi.fn<() => void>(), read);
  for (const handler of fake.idle) handler();
  first?.destroy();
  state.dark = true;
  const ready = vi.fn<() => void>();
  const second = createBaseMap(fake.library, host, "dark", ready, read);
  expect(fake.made).toHaveLength(1);
  expect(fake.overlays[0]?.map).not.toBeNull();
  expect(fake.made[0]?.setOptions).toHaveLength(1);
  // Google was already idle: ready is told at once, after the call returns.
  expect(ready).not.toHaveBeenCalled();
  await Promise.resolve();
  expect(ready).toHaveBeenCalledTimes(1);
  second?.destroy();
  // A handle let go before Google was idle is never told.
  const late = vi.fn<() => void>();
  const other = element();
  const third = createBaseMap(fake.library, other, "light", late, read);
  third?.destroy();
  for (const handler of fake.idle) handler();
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
    still,
  );
  map?.panBy(60, 0);
  expect(fake.panBy).not.toHaveBeenCalled();
  expect(fake.moveCamera).not.toHaveBeenCalled();
});
