import { afterEach, expect, test, vi } from "vitest";

import type { MakeBaseMap } from "./base-map";
import type { BaseMap, MapsState, PlaceSearchService, RouteService } from "./context";
import { startMaps } from "./index";

/** planning#197: the loader offers the base map, and a refused key or a failed map makes Maps unavailable for good. */
const services = {
  places: {
    suggest: vi.fn<PlaceSearchService["suggest"]>(),
    choose: vi.fn<PlaceSearchService["choose"]>(),
    abandon: vi.fn<PlaceSearchService["abandon"]>(),
  },
  routes: { walk: vi.fn<RouteService["walk"]>(), drive: vi.fn<RouteService["drive"]>() },
};

const handle: BaseMap = {
  pane: () => null,
  place: () => null,
  zoom: () => null,
  subscribe: () => () => {},
  setTheme: vi.fn<BaseMap["setTheme"]>(),
  panBy: vi.fn<BaseMap["panBy"]>(),
  zoomBy: vi.fn<BaseMap["zoomBy"]>(),
  framed: () => true,
  fit: vi.fn<BaseMap["fit"]>(),
  frame: vi.fn<BaseMap["frame"]>(),
  destroy: vi.fn<BaseMap["destroy"]>(),
};

const read = (): string => "#000000";

/** A fictional line the caller passes (planning#265). */
const line = [
  { lat: 12.34, lng: 56.78 },
  { lat: 12.4, lng: 56.8 },
];

async function started(makeMap: MakeBaseMap) {
  const reports: MapsState[] = [];
  const stop = startMaps("fake-key-for-tests", (state) => reports.push(state), {
    load: (_apiKey, offerMap) => {
      offerMap(makeMap);
      return Promise.resolve(services);
    },
    reset: vi.fn<() => void>(),
    read,
  });
  await vi.waitFor(() => expect(reports.at(-1)?.status).toBe("ready"));
  return { reports, stop };
}

const statuses = (reports: readonly MapsState[]) => reports.map((state) => state.status);

afterEach(() => {
  Reflect.deleteProperty(window, "gm_authFailure");
});

test("planning#197 AC2 ready offers the base map, made with the element, theme and token reader", async () => {
  const makeMap = vi.fn<MakeBaseMap>(() => handle);
  const { reports, stop } = await started(makeMap);
  const factory = reports.at(-1)?.baseMap;
  const element = document.createElement("div");
  const ready = vi.fn<() => void>();
  const onFail = vi.fn<() => void>();
  expect(factory?.(element, "dark", ready, onFail, line)).toBe(handle);
  expect(makeMap).toHaveBeenCalledExactlyOnceWith(element, "dark", ready, read, onFail, line);
  stop();
});

test("the base map is offered before search and routes are in, and the same one stays if they fail", async () => {
  const reports: MapsState[] = [];
  const gate: { fail?: (cause: Error) => void } = {};
  const stop = startMaps("fake-key-for-tests", (state) => reports.push(state), {
    load: (_apiKey, offerMap) => {
      offerMap(() => handle);
      return new Promise((_resolve, reject) => {
        gate.fail = reject;
      });
    },
    reset: vi.fn<() => void>(),
    read,
  });
  const offered = reports.at(-1)?.baseMap;
  expect(offered).toBeDefined();
  expect(statuses(reports)).toEqual(["loading"]);
  gate.fail?.(new Error("places blocked key=abc"));
  await vi.waitFor(() => expect(statuses(reports)).toEqual(["loading", "unavailable"]));
  expect(reports.at(-1)?.baseMap).toBe(offered);
  stop();
});

test("planning#241 a base map that shows no tiles is reported to the map layer alone; Maps stays ready", async () => {
  const makeMap = vi.fn<MakeBaseMap>(() => handle);
  const { reports, stop } = await started(makeMap);
  const onFail = vi.fn<() => void>();
  reports
    .at(-1)
    ?.baseMap?.(document.createElement("div"), "light", vi.fn<() => void>(), onFail, line);
  makeMap.mock.calls[0]?.[4]();
  expect(onFail).toHaveBeenCalledTimes(1);
  expect(statuses(reports)).toEqual(["loading", "ready"]);
  stop();
});

test("planning#197 AC6 gm_authFailure makes Maps unavailable after ready, once, with no retry and no base map", async () => {
  const makeMap = vi.fn<MakeBaseMap>(() => handle);
  const { reports, stop } = await started(makeMap);
  const factory = reports.at(-1)?.baseMap;
  window.gm_authFailure?.();
  window.gm_authFailure?.();
  expect(statuses(reports)).toEqual(["loading", "ready", "unavailable"]);
  expect(reports.at(-1)?.baseMap).toBeUndefined();
  // A factory handed out before the refusal makes nothing any more.
  expect(
    factory?.(
      document.createElement("div"),
      "light",
      vi.fn<() => void>(),
      vi.fn<() => void>(),
      line,
    ),
  ).toBeNull();
  expect(makeMap).not.toHaveBeenCalled();
  window.dispatchEvent(new Event("online"));
  expect(statuses(reports)).toEqual(["loading", "ready", "unavailable"]);
  stop();
});

test("planning#197 AC6 gm_authFailure before the libraries answer keeps Maps unavailable", async () => {
  const reports: MapsState[] = [];
  const gate: { answer?: (value: typeof services) => void; offer?: (make: MakeBaseMap) => void } =
    {};
  const pending = new Promise<typeof services>((resolve) => {
    gate.answer = resolve;
  });
  const stop = startMaps("fake-key-for-tests", (state) => reports.push(state), {
    load: (_apiKey, offerMap) => {
      gate.offer = offerMap;
      return pending;
    },
    reset: vi.fn<() => void>(),
    read,
  });
  window.gm_authFailure?.();
  gate.offer?.(() => handle);
  gate.answer?.(services);
  await pending;
  await Promise.resolve();
  expect(statuses(reports)).toEqual(["unavailable"]);
  stop();
});

test("planning#197 AC6 a map that cannot be made makes Maps unavailable", async () => {
  const { reports, stop } = await started(() => null);
  expect(
    reports
      .at(-1)
      ?.baseMap?.(
        document.createElement("div"),
        "light",
        vi.fn<() => void>(),
        vi.fn<() => void>(),
        line,
      ),
  ).toBeNull();
  expect(statuses(reports)).toEqual(["loading", "ready", "unavailable"]);
  stop();
});

test("planning#197 after stop the auth handler is removed and reports nothing", async () => {
  const { reports, stop } = await started(() => handle);
  stop();
  expect(window.gm_authFailure).toBeUndefined();
  expect(statuses(reports)).toEqual(["loading", "ready"]);
});

test("planning#197 AC7 a load that failed offline is not retried once the key was refused", async () => {
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  try {
    const reports: MapsState[] = [];
    const load = vi.fn<() => Promise<never>>(() => Promise.reject(new Error("offline key=abc")));
    const stop = startMaps("fake-key-for-tests", (state) => reports.push(state), {
      load,
      reset: vi.fn<() => void>(),
      read,
    });
    await vi.waitFor(() => expect(statuses(reports)).toEqual(["unavailable"]));
    window.gm_authFailure?.();
    window.dispatchEvent(new Event("online"));
    expect(load).toHaveBeenCalledTimes(1);
    expect(statuses(reports).every((status) => status === "unavailable")).toBe(true);
    stop();
  } finally {
    Reflect.deleteProperty(navigator, "onLine");
  }
});
