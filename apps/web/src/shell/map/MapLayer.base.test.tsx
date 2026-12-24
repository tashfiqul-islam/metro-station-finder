import { baselineDataset } from "@metro/core";
import type { Coordinate } from "@metro/core";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { StrictMode } from "react";
import type { ReactNode } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { allowConsoleError } from "../../../test-support/console-guard";
import { createBaseMap } from "../../adapters/maps/base-map";
import { MapsContext } from "../../adapters/maps/context";
import type { BaseMap, BaseMapFactory, MapsState, PanePoint } from "../../adapters/maps/context";
import { MissingMapToken } from "../../adapters/maps/map-style";
import { applyPreference } from "../../theme/theme";
import MapLayer from "./MapLayer";
import { NO_OVERLAY } from "./overlay";

/** planning#197: the map layer over the Google base map, with a fake handle in place of Google. */
beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
type Report = (entries: readonly { readonly contentRect: DOMRect }[]) => void;

/**
 * The size `.gmap` reports: a laid-out map unless a test says otherwise. The browser's ResizeObserver reports a
 * non-zero size when observing starts, and layout (`getBoundingClientRect`) gives the same size; only `.gmap` is
 * answered here (every other box stays happy-dom's empty one), so the schematic's own sizing is unchanged.
 */
const gmapSize = { width: 800, height: 600, reports: new Set<Report>() };
beforeEach(() => {
  gmapSize.width = 800;
  gmapSize.height = 600;
  gmapSize.reports.clear();
  const Native = globalThis.ResizeObserver;
  class Observer extends Native {
    readonly report: Report;
    constructor(callback: Report) {
      super(() => {});
      this.report = callback;
    }
    override observe(target: Element): void {
      if (!target.classList.contains("gmap")) return;
      gmapSize.reports.add(this.report);
      if (gmapSize.width > 0 && gmapSize.height > 0)
        this.report([{ contentRect: new DOMRect(0, 0, gmapSize.width, gmapSize.height) }]);
    }
    override disconnect(): void {
      gmapSize.reports.delete(this.report);
    }
  }
  vi.stubGlobal("ResizeObserver", Observer);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function box(
    this: Element,
  ) {
    return this.classList.contains("gmap")
      ? new DOMRect(0, 0, gmapSize.width, gmapSize.height)
      : new DOMRect();
  });
});

/** Resizes `.gmap`, as the browser reports a viewport or sheet change. */
function resizeGmap(width: number, height: number): void {
  gmapSize.width = width;
  gmapSize.height = height;
  act(() => {
    for (const report of gmapSize.reports)
      report([{ contentRect: new DOMRect(0, 0, width, height) }]);
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  cleanup();
  for (const pane of document.querySelectorAll(".fake-pane")) pane.remove();
  document.documentElement.removeAttribute("data-theme");
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

function fakeHandle(scale = 100) {
  const listeners = new Set<() => void>();
  // Google's overlay pane: the marks are drawn into it.
  const pane = document.createElement("div");
  pane.className = "fake-pane";
  document.body.append(pane);
  return {
    pane: (): Element | null => pane,
    // A linear projection: one degree is `scale` pixels.
    place: ({ lat, lng }: Coordinate): PanePoint | null => ({
      x: lng * scale,
      y: -lat * scale,
    }),
    zoom: () => 12,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setTheme: vi.fn<BaseMap["setTheme"]>(),
    panBy: vi.fn<BaseMap["panBy"]>(),
    zoomBy: vi.fn<BaseMap["zoomBy"]>(),
    framed: vi.fn<BaseMap["framed"]>(() => true),
    fit: vi.fn<BaseMap["fit"]>(),
    frame: vi.fn<BaseMap["frame"]>(),
    destroy: vi.fn<BaseMap["destroy"]>(),
    draw: () => {
      for (const listener of listeners) listener();
    },
  };
}

const state = (patch: Partial<MapsState>): MapsState => ({
  status: "ready",
  routes: null,
  places: null,
  load: vi.fn<() => void>(),
  ...patch,
});

function withMaps(value: MapsState, children: ReactNode) {
  return <MapsContext value={value}>{children}</MapsContext>;
}

const svg = (): SVGSVGElement | null => document.querySelector(".line-map svg");
/** The map's svg, which must be there. */
const map = (): SVGSVGElement => {
  const element = svg();
  if (element === null) throw new Error("no map");
  return element;
};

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

test("planning#197 AC2 the schematic stays until Google reports idle, then the svg is the overlay over .gmap", () => {
  const handle = fakeHandle();
  let ready: (() => void) | null = null;
  const factory = vi.fn<BaseMapFactory>((_element, _theme, onReady) => {
    ready = onReady;
    return handle;
  });
  render(withMaps(state({ baseMap: factory }), <MapLayer overlay={NO_OVERLAY} />));
  expect(factory).toHaveBeenCalledTimes(1);
  expect(factory.mock.calls[0]?.[0]).toBe(document.querySelector(".gmap"));
  expect(factory.mock.calls[0]?.[1]).toBe("light");
  expect(document.querySelector(".gmap")?.hasAttribute("data-ready")).toBe(false);
  expect(svg()?.classList.contains("map--overlay")).toBe(false);
  expect(document.querySelector(".map__bg")).not.toBeNull();
  act(() => ready?.());
  expect(document.querySelector(".gmap")?.hasAttribute("data-ready")).toBe(true);
  expect(svg()?.classList.contains("map--overlay")).toBe(true);
  expect(document.querySelector(".map__bg")).toBeNull();
  // The keyboard model is unchanged: one application stop, its keys move Google's camera.
  expect(svg()?.getAttribute("role")).toBe("application");
  fireEvent.keyDown(map(), { key: "ArrowRight" });
  fireEvent.keyDown(map(), { key: "+" });
  fireEvent.keyDown(map(), { key: "0" });
  expect(handle.panBy).toHaveBeenCalledWith(60, 0);
  expect(handle.zoomBy).toHaveBeenCalledWith(1);
  expect(handle.fit).toHaveBeenCalledTimes(1);
  // Each Google draw re-places the marks.
  act(() => handle.draw());
  expect(document.querySelectorAll(".map__pin")).toHaveLength(16);
});

test("planning#272 the factory receives the line to fit: every baseline station's coordinate, in order", () => {
  const factory = vi.fn<BaseMapFactory>(() => fakeHandle());
  render(withMaps(state({ baseMap: factory }), <MapLayer overlay={NO_OVERLAY} />));
  expect(factory).toHaveBeenCalledTimes(1);
  const line = baselineDataset.stations.map((station) => station.coordinate);
  expect(line).toHaveLength(16);
  expect(factory.mock.calls[0]?.[4]).toEqual(line);
});

test("planning#241 the base map shows only while .gmap has a size; the schematic stays while it has none", () => {
  gmapSize.height = 0;
  const handle = fakeHandle();
  let ready: (() => void) | null = null;
  const factory = vi.fn<BaseMapFactory>((_element, _theme, onReady) => {
    ready = onReady;
    return handle;
  });
  render(withMaps(state({ baseMap: factory }), <MapLayer overlay={NO_OVERLAY} />));
  act(() => ready?.());
  // Google is ready, but the map has no height above the sheet: the schematic stays opaque.
  expect(document.querySelector(".gmap")?.hasAttribute("data-ready")).toBe(true);
  expect(svg()?.classList.contains("map--overlay")).toBe(false);
  expect(document.querySelector(".map__bg")).not.toBeNull();
  resizeGmap(800, 600);
  expect(svg()?.classList.contains("map--overlay")).toBe(true);
  resizeGmap(800, 0);
  expect(svg()?.classList.contains("map--overlay")).toBe(false);
  expect(document.querySelector(".map__bg")).not.toBeNull();
});

test("planning#291 the base map shows from the laid-out size, with no ResizeObserver report (no rendering update)", () => {
  // A ResizeObserver reports only in a rendering update. Inferred cause of planning#291: hosted WebKit made none for
  // about 6.5 s (run 49647481701: no screencast frame between 13349 and 19895 ms).
  vi.stubGlobal(
    "ResizeObserver",
    class Silent extends globalThis.ResizeObserver {
      override observe(): void {}
    },
  );
  const handle = fakeHandle();
  let ready: (() => void) | null = null;
  const factory = vi.fn<BaseMapFactory>((_element, _theme, onReady) => {
    ready = onReady;
    return handle;
  });
  render(withMaps(state({ baseMap: factory }), <MapLayer overlay={NO_OVERLAY} />));
  act(() => ready?.());
  expect(svg()?.classList.contains("map--overlay")).toBe(true);
  expect(document.querySelector(".map__bg")).toBeNull();
});

test("planning#241 a base map that never shows its tiles is dropped alone; the schematic stays", () => {
  const handle = fakeHandle();
  let fail: (() => void) | null = null;
  const factory = vi.fn<BaseMapFactory>((_element, _theme, _onReady, onFail) => {
    fail = onFail;
    return handle;
  });
  render(withMaps(state({ baseMap: factory }), <MapLayer overlay={NO_OVERLAY} />));
  act(() => fail?.());
  expect(handle.destroy).toHaveBeenCalledWith();
  expect(document.querySelector(".gmap")).toBeNull();
  expect(svg()?.classList.contains("map--overlay")).toBe(false);
  expect(document.querySelector(".map__bg")).not.toBeNull();
  expect(factory).toHaveBeenCalledTimes(1);
});

test("planning#197 AC4 a theme change restyles the same map, and no new map is made", () => {
  const handle = fakeHandle();
  let ready: (() => void) | null = null;
  const factory = vi.fn<BaseMapFactory>((_element, _theme, onReady) => {
    ready = onReady;
    return handle;
  });
  render(withMaps(state({ baseMap: factory }), <MapLayer overlay={NO_OVERLAY} />));
  act(() => ready?.());
  act(() => applyPreference("dark", document.documentElement));
  expect(handle.setTheme).toHaveBeenLastCalledWith("dark");
  act(() => applyPreference("light", document.documentElement));
  expect(handle.setTheme).toHaveBeenLastCalledWith("light");
  expect(factory).toHaveBeenCalledTimes(1);
});

test("planning#197 AC6 when Maps becomes unavailable the map is let go and the schematic is drawn again", () => {
  const handle = fakeHandle();
  let ready: (() => void) | null = null;
  const factory: BaseMapFactory = (_element, _theme, onReady) => {
    ready = onReady;
    return handle;
  };
  const view = render(withMaps(state({ baseMap: factory }), <MapLayer overlay={NO_OVERLAY} />));
  act(() => ready?.());
  expect(svg()?.classList.contains("map--overlay")).toBe(true);
  view.rerender(withMaps(state({ status: "unavailable" }), <MapLayer overlay={NO_OVERLAY} />));
  expect(handle.destroy).toHaveBeenCalledTimes(1);
  expect(document.querySelector(".gmap")).toBeNull();
  expect(svg()?.classList.contains("map--overlay")).toBe(false);
  expect(document.querySelector(".map__bg")).not.toBeNull();
});

const missingToken: BaseMapFactory = () => {
  throw new MissingMapToken("--color-map-land-built");
};

test("planning#197 a missing map token draws the schematic alone, with no message from the error", () => {
  allowConsoleError("MissingMapToken: --color-map-land-built");
  render(withMaps(state({ baseMap: missingToken }), <MapLayer overlay={NO_OVERLAY} />));
  expect(document.querySelector(".map__bg")).not.toBeNull();
  expect(document.querySelector(".gmap")).toBeNull();
  expect(document.body.textContent).not.toContain("--color-map");
});

test("planning#197 AC2 a route that does not opt in never asks for Google, even when used", () => {
  const load = vi.fn<() => void>();
  render(withMaps(state({ status: "idle", load }), <MapLayer overlay={NO_OVERLAY} />));
  fireEvent.pointerDown(map(), { button: 0, pointerId: 1 });
  fireEvent.keyDown(map(), { key: "ArrowUp" });
  expect(load).not.toHaveBeenCalled();
});

test("planning#353 on Data Saver a Show Google map button asks for Google, and goes once asked", () => {
  Object.defineProperty(navigator, "connection", {
    value: { saveData: true },
    configurable: true,
  });
  try {
    const load = vi.fn<() => void>();
    const view = render(
      withMaps(state({ status: "idle", load }), <MapLayer overlay={NO_OVERLAY} loadsGoogle />),
    );
    const button = document.querySelector<HTMLButtonElement>("button.map-load");
    expect(button?.textContent).toBe("Show Google map");
    fireEvent.click(button ?? map());
    expect(load).toHaveBeenCalledTimes(1);
    view.rerender(
      withMaps(state({ status: "loading", load }), <MapLayer overlay={NO_OVERLAY} loadsGoogle />),
    );
    expect(document.querySelector("button.map-load")).toBeNull();
    // A route that does not load Google offers nothing.
    view.rerender(withMaps(state({ status: "idle", load }), <MapLayer overlay={NO_OVERLAY} />));
    expect(document.querySelector("button.map-load")).toBeNull();
  } finally {
    Reflect.deleteProperty(navigator, "connection");
  }
});

test("planning#353 on Data Saver and offline no Show Google map button is offered: it would do nothing", () => {
  Object.defineProperty(navigator, "connection", {
    value: { saveData: true },
    configurable: true,
  });
  const offline = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  try {
    render(
      withMaps(
        state({ status: "idle", load: vi.fn<() => void>() }),
        <MapLayer overlay={NO_OVERLAY} loadsGoogle />,
      ),
    );
    expect(document.querySelector("button.map-load")).toBeNull();
  } finally {
    offline.mockRestore();
    Reflect.deleteProperty(navigator, "connection");
  }
});

test("planning#197 AC2 on a route that opts in, each map interaction asks again (the provider keeps it to one load)", () => {
  const load = vi.fn<() => void>();
  render(withMaps(state({ status: "idle", load }), <MapLayer overlay={NO_OVERLAY} loadsGoogle />));
  // Opening the map asks nothing here: the provider asks on open (planning#353).
  expect(load).not.toHaveBeenCalled();
  fireEvent.keyDown(map(), { key: "Tab" });
  expect(load).not.toHaveBeenCalled();
  fireEvent.keyDown(map(), { key: "ArrowUp" });
  expect(load).toHaveBeenCalledWith();
  load.mockClear();
  fireEvent.wheel(map(), { deltaY: 100 });
  fireEvent.pointerDown(map(), { button: 0, pointerId: 2 });
  for (const name of ["Zoom in", "Zoom out", "Show whole line"])
    fireEvent.click(document.querySelector(`[aria-label="${name}"]`) ?? map());
  expect(load).toHaveBeenCalledTimes(5);
});

/** Renders the map over a fake base map that has reported idle. */
function overBase(handle: BaseMap) {
  let ready: (() => void) | null = null;
  const factory: BaseMapFactory = (_element, _theme, onReady) => {
    ready = onReady;
    return handle;
  };
  const view = render(withMaps(state({ baseMap: factory }), <MapLayer overlay={NO_OVERLAY} />));
  act(() => ready?.());
  return view;
}

test("planning#197 AC8 every map key and button moves Google's camera; other keys stay the browser's", () => {
  const handle = fakeHandle();
  overBase(handle);
  for (const key of ["=", "-", "_", "ArrowDown"]) fireEvent.keyDown(map(), { key });
  expect(handle.zoomBy.mock.calls).toEqual([[1], [-1], [-1]]);
  expect(handle.panBy).toHaveBeenCalledWith(0, 60);
  expect(fireEvent.keyDown(map(), { key: "x" })).toBe(true);
  expect(fireEvent.keyDown(map(), { key: "ArrowLeft", ctrlKey: true })).toBe(true);
  fireEvent.click(document.querySelector('[aria-label="Zoom in"]') ?? map());
  fireEvent.click(document.querySelector('[aria-label="Zoom out"]') ?? map());
  fireEvent.click(document.querySelector('[aria-label="Show whole line"]') ?? map());
  expect(handle.zoomBy.mock.calls.slice(3)).toEqual([[1], [-1]]);
  expect(handle.fit).toHaveBeenCalledWith();
});

test("planning#197 every station name is drawn from one Google level past the fit", () => {
  // Far apart, so no label collides with another and each is drawn.
  const handle = { ...fakeHandle(100_000), zoom: () => 14 };
  overBase(handle);
  act(() => handle.draw());
  expect(document.querySelectorAll(".map__label, .map__pill-text")).toHaveLength(16);
});

test("planning#197 a mark Google cannot place leaves the schematic, and a position it cannot place is drawn schematic", () => {
  const blind = { ...fakeHandle(), place: () => null, zoom: () => null };
  const view = overBase(blind);
  expect(map().classList.contains("map--overlay")).toBe(false);
  view.unmount();
  // Stations placed, the (synthetic) position not: it falls back to the schematic projection.
  const partial = fakeHandle();
  const placeOnlyNorth: BaseMap["place"] = (c) => (c.lat < 0 ? null : partial.place(c));
  let ready: (() => void) | null = null;
  const factory: BaseMapFactory = (_element, _theme, onReady) => {
    ready = onReady;
    return { ...partial, place: placeOnlyNorth };
  };
  render(
    withMaps(
      state({ baseMap: factory }),
      <MapLayer overlay={{ ...NO_OVERLAY, position: { lat: -1.5, lng: 2.5 } }} />,
    ),
  );
  act(() => ready?.());
  expect(map().classList.contains("map--overlay")).toBe(true);
  expect(document.querySelector(".map__me")).not.toBeNull();
});

test("planning#197 Google answering after the map layer is gone changes nothing", () => {
  let ready: (() => void) | null = null;
  const handle = fakeHandle();
  const factory: BaseMapFactory = (_element, _theme, onReady) => {
    ready = onReady;
    return handle;
  };
  const view = render(withMaps(state({ baseMap: factory }), <MapLayer overlay={NO_OVERLAY} />));
  view.unmount();
  expect(() => act(() => ready?.())).not.toThrow();
  expect(handle.destroy).toHaveBeenCalledTimes(1);
});

test("planning#197 AC4 under System the OS preference picks the theme the map is made in", () => {
  const original = window.matchMedia;
  let dark = true;
  const lists: EventTarget[] = [];
  const media = (query: string): MediaQueryList => {
    const list = Object.assign(new EventTarget(), {
      matches: query.includes("dark") && dark,
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
    });
    lists.push(list);
    return list;
  };
  window.matchMedia = media;
  try {
    const handle = fakeHandle();
    let ready: (() => void) | null = null;
    const factory = vi.fn<BaseMapFactory>((_element, _theme, onReady) => {
      ready = onReady;
      return handle;
    });
    render(withMaps(state({ baseMap: factory }), <MapLayer overlay={NO_OVERLAY} />));
    expect(ready).not.toBeNull();
    act(() => ready?.());
    expect(factory.mock.calls[0]?.[1]).toBe("dark");
    dark = false;
    act(() => {
      for (const list of lists) list.dispatchEvent(new Event("change"));
    });
    expect(factory).toHaveBeenCalledTimes(1);
  } finally {
    window.matchMedia = original;
  }
});

test("planning#197 AC7 offline, a map interaction asks for nothing", () => {
  const load = vi.fn<() => void>();
  const offline = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  try {
    render(
      withMaps(state({ status: "idle", load }), <MapLayer overlay={NO_OVERLAY} loadsGoogle />),
    );
    fireEvent.keyDown(map(), { key: "ArrowUp" });
    expect(load).not.toHaveBeenCalled();
  } finally {
    offline.mockRestore();
  }
});

test("planning#197 under StrictMode exactly one Map is made, and the marks go into Google's pane", async () => {
  let made = 0;
  const pane = document.createElement("div");
  pane.className = "fake-pane";
  document.body.append(pane);
  const idle: (() => void)[] = [];
  class FakeMap {
    constructor() {
      made += 1;
    }
    setOptions(): void {}
    fitBounds(): void {}
    panBy(): void {}
    getCenter(): { lat(): number; lng(): number } | undefined {
      return { lat: () => 0, lng: () => 0 };
    }
    moveCamera(): void {}
    getZoom(): number {
      return 12;
    }
    setZoom(): void {}
    addListener(_event: string, handler: () => void) {
      idle.push(handler);
      return { remove: () => {} };
    }
  }
  class FakeOverlay {
    map: FakeMap | null = null;
    /** Like Google: adding to a map calls `onAdd`, then `draw`. */
    setMap(target: FakeMap | null): void {
      this.map = target;
      for (const name of target === null ? ["onRemove"] : ["onAdd", "draw"]) {
        const hook: unknown = Reflect.get(this, name);
        if (typeof hook === "function") Reflect.apply(hook, this, []);
      }
    }
    getPanes() {
      return this.map === null ? null : { overlayLayer: pane };
    }
    getProjection() {
      return {
        fromLatLngToDivPixel: ({ lat, lng }: Coordinate) => new FakePoint(lng, -lat),
        fromDivPixelToLatLng: ({ x, y }: { x: number; y: number }) => ({
          lat: () => -y,
          lng: () => x,
        }),
      };
    }
  }
  const fail = vi.fn<() => void>();
  const factory: BaseMapFactory = (element, theme, onReady, _onFail, line) =>
    createBaseMap(
      { Map: FakeMap, OverlayView: FakeOverlay },
      element,
      theme,
      onReady,
      () => "#000000",
      fail,
      line,
    );
  render(
    <StrictMode>
      {withMaps(state({ baseMap: factory }), <MapLayer overlay={NO_OVERLAY} />)}
    </StrictMode>,
  );
  expect(made).toBe(1);
  await act(async () => {
    for (const handler of idle) handler();
    await Promise.resolve();
  });
  expect(made).toBe(1);
  expect(fail).not.toHaveBeenCalled();
  expect(map().classList.contains("map--overlay")).toBe(true);
  expect(pane.querySelectorAll(".map__pin")).toHaveLength(16);
});

/** How many station names are drawn. */
const labels = (): number => document.querySelectorAll(".map__label, .map__pill-text").length;

test("planning#197 a Google draw is committed at once: the marks never lag a zoom by a frame", () => {
  // Far apart, so every label fits once the zoom shows them all.
  let zoom = 12;
  const handle = { ...fakeHandle(100_000), zoom: () => zoom };
  overBase(handle);
  const before = labels();
  zoom = 14;
  // Outside act, as Google calls draw(): the DOM is updated before the call returns.
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", false);
  try {
    handle.draw();
    expect(labels()).toBe(16);
    expect(before).toBeLessThan(16);
  } finally {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  }
});

test("planning#345 over the base map a walk is drawn in Google's pane and framed by Google's camera, then let go", () => {
  const handle = fakeHandle();
  let ready: (() => void) | null = null;
  const factory = vi.fn<BaseMapFactory>((_element, _theme, onReady) => {
    ready = onReady;
    return handle;
  });
  const pallabi = baselineDataset.stations.find((station) => station.id === "pallabi");
  if (pallabi === undefined) throw new Error("no Pallabi");
  // A synthetic place and path, never a real street.
  const origin = { lat: 23.8, lng: 90.4 };
  const path = [origin, { lat: 23.81, lng: 90.41 }, pallabi.coordinate];
  const overlay = { highlighted: [pallabi.id], position: null, trip: null, walk: { origin, path } };
  const { rerender } = render(
    withMaps(state({ baseMap: factory }), <MapLayer overlay={overlay} />),
  );
  expect(handle.frame).not.toHaveBeenCalled();
  act(() => ready?.());
  expect(handle.frame).toHaveBeenCalledExactlyOnceWith([origin, pallabi.coordinate, ...path], {
    x: 76,
    y: 40,
  });
  act(() => handle.draw());
  expect(document.querySelectorAll(".fake-pane .map__walk")).toHaveLength(1);
  // A Google draw (a drag, a zoom) never moves the camera again.
  act(() => handle.draw());
  expect(handle.frame).toHaveBeenCalledTimes(1);
  rerender(withMaps(state({ baseMap: factory }), <MapLayer overlay={NO_OVERLAY} />));
  expect(handle.fit).toHaveBeenCalledTimes(1);
  expect(document.querySelector(".fake-pane .map__walk")).toBeNull();
});
