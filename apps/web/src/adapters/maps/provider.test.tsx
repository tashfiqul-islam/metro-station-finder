import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode, useEffect } from "react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import { assertNoUnexpectedConsoleError } from "../../../test-support/console-guard";
import { useMaps } from "./context";
import type { PlaceSearchService, RouteService } from "./context";
import { LOAD_WATCHDOG_MS } from "./index";
import { MapsProvider } from "./provider";

interface Loaded {
  readonly places: PlaceSearchService;
  readonly routes: RouteService;
}

type Load = () => Promise<Loaded>;

/** Fake services: the provider publishes what its loader answered. */
const loaded: Loaded = {
  places: {
    suggest: vi.fn<PlaceSearchService["suggest"]>(),
    choose: vi.fn<PlaceSearchService["choose"]>(),
    abandon: vi.fn<PlaceSearchService["abandon"]>(),
  },
  routes: { walk: vi.fn<RouteService["walk"]>(), drive: vi.fn<RouteService["drive"]>() },
};

function noop(): void {}

function deferred<T>() {
  const handle: { resolve: (value: T) => void; reject: (reason: unknown) => void } = {
    resolve: noop,
    reject: noop,
  };
  const promise = new Promise<T>((resolve, reject) => {
    handle.resolve = resolve;
    handle.reject = reject;
  });
  return { promise, ...handle };
}

function Probe() {
  const { status, routes, places, load } = useMaps();
  const parts = [
    status,
    routes === null ? "no-routes" : "routes",
    places === null ? "no-places" : "places",
  ];
  return (
    <>
      <p>{parts.join("/")}</p>
      <button type="button" onClick={load}>
        ask
      </button>
    </>
  );
}

function mount(
  props: {
    apiKey?: string | null;
    load?: () => Promise<Loaded>;
    reset?: () => void;
    loadOnOpen?: boolean;
    lean?: () => boolean;
  },
  strict = false,
) {
  const tree = (
    <MapsProvider {...props}>
      <Probe />
    </MapsProvider>
  );
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
}

const ask = (): void => {
  fireEvent.click(screen.getByRole("button", { name: "ask" }));
};

beforeAll(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  // The adapter chunk the provider fetches on the first request; loaded once here, so each test waits only for it
  // to resolve.
  await import("./index");
});

/** Lets the provider's import of the adapter chunk resolve and its loader mount. */
const chunkLoaded = () =>
  act(async () => {
    await import("./index");
  });
afterEach(cleanup);
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

test("METRO-88 without a key nothing is loaded, even when asked, and the status is unavailable", () => {
  const load = vi.fn<Load>(() => Promise.resolve(loaded));
  mount({ apiKey: null, load });
  expect(screen.getByText("unavailable/no-routes/no-places")).toBeTruthy();
  ask();
  expect(load).not.toHaveBeenCalled();
});

test("METRO-177 the defaults read the build key and the real loader: no key in tests, so nothing loads", () => {
  render(
    <MapsProvider>
      <Probe />
    </MapsProvider>,
  );
  ask();
  expect(screen.getByText("unavailable/no-routes/no-places")).toBeTruthy();
});

/** Shows whether the published services are the very ones the fake loader answered. */
function Services() {
  const { places, routes, load: request } = useMaps();
  return (
    <button type="button" onClick={request}>
      {places === loaded.places && routes === loaded.routes ? "same" : "other"}
    </button>
  );
}

test("METRO-177 the services the loader answers are the ones published", async () => {
  const load = vi.fn<Load>(() => Promise.resolve(loaded));
  render(
    <MapsProvider apiKey="fake-key-for-tests" load={load}>
      <Services />
    </MapsProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "other" }));
  expect(await screen.findByRole("button", { name: "same" })).toBeTruthy();
});

test("METRO-88 the default key comes from the build environment, which has none in tests", () => {
  const load = vi.fn<Load>(() => Promise.resolve(loaded));
  mount({ load });
  expect(screen.getByText("unavailable/no-routes/no-places")).toBeTruthy();
  expect(load).not.toHaveBeenCalled();
});

test("METRO-114 mounting loads nothing: the status is idle until something asks", async () => {
  const load = vi.fn<Load>(() => Promise.resolve(loaded));
  mount({ apiKey: "fake-key-for-tests", load });
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.getByText("idle/no-routes/no-places")).toBeTruthy();
  expect(load).not.toHaveBeenCalled();
});

test("planning#353 loadOnOpen asks once when the app opens, under StrictMode too; never with no key", async () => {
  const load = vi.fn<Load>(() => Promise.resolve(loaded));
  mount({ apiKey: "fake-key-for-tests", load, loadOnOpen: true, lean: () => false }, true);
  await chunkLoaded();
  expect(await screen.findByText("ready/routes/places")).toBeTruthy();
  expect(load).toHaveBeenCalledExactlyOnceWith("fake-key-for-tests", expect.any(Function));
  cleanup();
  const keyless = vi.fn<Load>(() => Promise.resolve(loaded));
  mount({ apiKey: null, load: keyless, loadOnOpen: true, lean: () => false });
  await chunkLoaded();
  expect(screen.getByText("unavailable/no-routes/no-places")).toBeTruthy();
  expect(keyless).not.toHaveBeenCalled();
});

test("planning#353 loadOnOpen waits for the window's load event when the page is still loading", async () => {
  const load = vi.fn<Load>(() => Promise.resolve(loaded));
  const loading = vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
  try {
    mount({ apiKey: "fake-key-for-tests", load, loadOnOpen: true, lean: () => false });
    await chunkLoaded();
    expect(screen.getByText("idle/no-routes/no-places")).toBeTruthy();
    act(() => {
      window.dispatchEvent(new Event("load"));
    });
  } finally {
    loading.mockRestore();
  }
  await chunkLoaded();
  expect(await screen.findByText("ready/routes/places")).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(1);
});

test("planning#353 loadOnOpen asks nothing on Data Saver or 2G; a later ask still loads", async () => {
  const load = vi.fn<Load>(() => Promise.resolve(loaded));
  mount({ apiKey: "fake-key-for-tests", load, loadOnOpen: true, lean: () => true });
  await chunkLoaded();
  expect(screen.getByText("idle/no-routes/no-places")).toBeTruthy();
  expect(load).not.toHaveBeenCalled();
  ask();
  await chunkLoaded();
  expect(await screen.findByText("ready/routes/places")).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(1);
});

test("planning#353 opened offline, loadOnOpen waits, then loads once the connection comes back", async () => {
  const load = vi.fn<Load>(() => Promise.resolve(loaded));
  const offline = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  try {
    mount({ apiKey: "fake-key-for-tests", load, loadOnOpen: true, lean: () => false });
    await chunkLoaded();
    expect(screen.getByText("idle/no-routes/no-places")).toBeTruthy();
    expect(load).not.toHaveBeenCalled();
  } finally {
    offline.mockRestore();
  }
  act(() => {
    window.dispatchEvent(new Event("online"));
  });
  await chunkLoaded();
  expect(await screen.findByText("ready/routes/places")).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(1);
});

test("planning#365 opened offline while the page is still loading, the connection back waits for the load event", async () => {
  const load = vi.fn<Load>(() => Promise.resolve(loaded));
  const offline = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const loading = vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
  try {
    mount({ apiKey: "fake-key-for-tests", load, loadOnOpen: true, lean: () => false });
    offline.mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    await chunkLoaded();
    expect(screen.getByText("idle/no-routes/no-places")).toBeTruthy();
    expect(load).not.toHaveBeenCalled();
    loading.mockReturnValue("complete");
    act(() => {
      window.dispatchEvent(new Event("load"));
    });
  } finally {
    offline.mockRestore();
    loading.mockRestore();
  }
  await chunkLoaded();
  expect(await screen.findByText("ready/routes/places")).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(1);
});

/** How many of these listener calls are for `online`. */
const onlineCalls = (calls: unknown[][]): number =>
  calls.filter(([type]) => type === "online").length;

test("planning#365 opened offline under StrictMode, loadOnOpen leaves one online listener and loads once", async () => {
  const load = vi.fn<Load>(() => Promise.resolve(loaded));
  const offline = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const added = vi.spyOn(window, "addEventListener");
  const removed = vi.spyOn(window, "removeEventListener");
  try {
    mount({ apiKey: "fake-key-for-tests", load, loadOnOpen: true, lean: () => false }, true);
    expect(onlineCalls(added.mock.calls) - onlineCalls(removed.mock.calls)).toBe(1);
    offline.mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
  } finally {
    offline.mockRestore();
    added.mockRestore();
    removed.mockRestore();
  }
  await chunkLoaded();
  expect(await screen.findByText("ready/routes/places")).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(1);
});

test("planning#365 opened offline and unmounted before the connection returns, loadOnOpen loads nothing", async () => {
  const load = vi.fn<Load>(() => Promise.resolve(loaded));
  const offline = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const removed = vi.spyOn(window, "removeEventListener");
  try {
    const view = mount({ apiKey: "fake-key-for-tests", load, loadOnOpen: true, lean: () => false });
    view.unmount();
    expect(removed.mock.calls.some(([type]) => type === "online")).toBe(true);
    offline.mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event("online"));
      window.dispatchEvent(new Event("load"));
    });
  } finally {
    offline.mockRestore();
    removed.mockRestore();
  }
  await chunkLoaded();
  expect(load).not.toHaveBeenCalled();
});

test("METRO-114 asking loads once (however often it is asked), shows loading, then publishes routes and places", async () => {
  const pending = deferred<Loaded>();
  const load = vi.fn<Load>(() => pending.promise);
  mount({ apiKey: "fake-key-for-tests", load });
  ask();
  ask();
  expect(screen.getByText("loading/no-routes/no-places")).toBeTruthy();
  await chunkLoaded();
  expect(load).toHaveBeenCalledExactlyOnceWith("fake-key-for-tests", expect.any(Function));
  await act(async () => {
    pending.resolve(loaded);
    await Promise.resolve();
  });
  expect(screen.getByText("ready/routes/places")).toBeTruthy();
  ask();
  expect(load).toHaveBeenCalledTimes(1);
});

test("METRO-88 a failed load is the unavailable state and logs nothing", async () => {
  const load = vi.fn<Load>(() => Promise.reject(new Error("script blocked key=abc")));
  mount({ apiKey: "fake-key-for-tests", load });
  ask();
  expect(await screen.findByText("unavailable/no-routes/no-places")).toBeTruthy();
  expect(document.body.textContent).not.toContain("key=abc");
  expect(assertNoUnexpectedConsoleError).not.toThrow();
});

test("METRO-114 a load that never answers is given up on after the watchdog, and a late answer is ignored", async () => {
  vi.useFakeTimers();
  try {
    const never = deferred<Loaded>();
    mount({ apiKey: "fake-key-for-tests", load: () => never.promise });
    ask();
    expect(screen.getByText("loading/no-routes/no-places")).toBeTruthy();
    await chunkLoaded();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LOAD_WATCHDOG_MS + 1);
    });
    expect(screen.getByText("unavailable/no-routes/no-places")).toBeTruthy();
    await act(async () => {
      never.resolve(loaded);
      await Promise.resolve();
    });
    expect(screen.getByText("unavailable/no-routes/no-places")).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

test("METRO-114 an answer before the watchdog cancels it", async () => {
  vi.useFakeTimers();
  try {
    mount({ apiKey: "fake-key-for-tests", load: () => Promise.resolve(loaded) });
    ask();
    await chunkLoaded();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LOAD_WATCHDOG_MS * 2);
    });
    expect(screen.getByText("ready/routes/places")).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

function setOnline(value: boolean): void {
  Object.defineProperty(navigator, "onLine", { configurable: true, value });
}

test("METRO-114 a load that failed offline is tried again when the connection returns", async () => {
  setOnline(false);
  try {
    const load = vi
      .fn<() => Promise<Loaded>>()
      .mockRejectedValueOnce(new Error("offline key=abc"))
      .mockResolvedValue(loaded);
    const reset = vi.fn<() => void>();
    mount({ apiKey: "fake-key-for-tests", load, reset });
    ask();
    expect(await screen.findByText("unavailable/no-routes/no-places")).toBeTruthy();
    expect(reset).not.toHaveBeenCalled();
    setOnline(true);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await Promise.resolve();
    });
    expect(reset).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("ready/routes/places")).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(2);
  } finally {
    Reflect.deleteProperty(navigator, "onLine");
  }
});

test("METRO-114 a load that failed while online is not retried by an online event", async () => {
  const load = vi.fn<Load>(() => Promise.reject(new Error("blocked")));
  const reset = vi.fn<() => void>();
  mount({ apiKey: "fake-key-for-tests", load, reset });
  ask();
  expect(await screen.findByText("unavailable/no-routes/no-places")).toBeTruthy();
  await act(async () => {
    window.dispatchEvent(new Event("online"));
    await Promise.resolve();
  });
  expect(reset).not.toHaveBeenCalled();
  expect(load).toHaveBeenCalledTimes(1);
});

test("METRO-88 unmounting before the load settles updates nothing", async () => {
  const slow = deferred<Loaded>();
  const failing = deferred<Loaded>();
  const first = mount({ apiKey: "fake-key-for-tests", load: () => slow.promise });
  ask();
  await chunkLoaded();
  first.unmount();
  const second = mount({ apiKey: "fake-key-for-tests", load: () => failing.promise });
  ask();
  await chunkLoaded();
  second.unmount();
  await act(async () => {
    slow.resolve(loaded);
    failing.reject(new Error("late"));
    await Promise.resolve();
  });
  expect(assertNoUnexpectedConsoleError).not.toThrow();
});

test("METRO-88 StrictMode re-runs the effect and still ends ready", async () => {
  const load = vi.fn<Load>(() => Promise.resolve(loaded));
  mount({ apiKey: "fake-key-for-tests", load }, true);
  ask();
  expect(await screen.findByText("ready/routes/places")).toBeTruthy();
});

test("METRO-88 useMaps outside a provider are unavailable and empty", () => {
  render(<Probe />);
  expect(screen.getByText("unavailable/no-routes/no-places")).toBeTruthy();
});

/** Asks for Maps from an effect, as the walking route does: StrictMode runs that effect twice on mount. */
function AsksOnMount() {
  const { status, load } = useMaps();
  useEffect(() => {
    load();
  }, [load]);
  return <p>{status}</p>;
}

/** Hands the test the `load` of the published state, so it can call it twice in one commit. */
let captured: () => void = noop;
function Capture() {
  const { load } = useMaps();
  useEffect(() => {
    captured = load;
  }, [load]);
  return null;
}

test("METRO-177 load() called twice in one commit starts one loader", async () => {
  const load = vi.fn<Load>(() => Promise.resolve(loaded));
  render(
    <MapsProvider apiKey="fake-key-for-tests" load={load}>
      <Capture />
    </MapsProvider>,
  );
  const first = captured;
  act(() => {
    first();
    first();
  });
  await chunkLoaded();
  await chunkLoaded();
  expect(load).toHaveBeenCalledExactlyOnceWith("fake-key-for-tests", expect.any(Function));
});

test("METRO-177 a StrictMode mount that asks from an effect starts one loader and leaves one online listener, and an offline failure retries once", async () => {
  setOnline(false);
  const added = vi.spyOn(window, "addEventListener");
  try {
    const load = vi
      .fn<() => Promise<Loaded>>()
      .mockRejectedValueOnce(new Error("offline key=abc"))
      .mockResolvedValue(loaded);
    const reset = vi.fn<() => void>();
    render(
      <StrictMode>
        <MapsProvider apiKey="fake-key-for-tests" load={load} reset={reset}>
          <AsksOnMount />
        </MapsProvider>
      </StrictMode>,
    );
    expect(await screen.findByText("unavailable")).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(1);
    expect(added.mock.calls.filter(([type]) => type === "online")).toHaveLength(1);
    setOnline(true);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await Promise.resolve();
    });
    expect(await screen.findByText("ready")).toBeTruthy();
    expect(reset).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledTimes(2);
  } finally {
    added.mockRestore();
    Reflect.deleteProperty(navigator, "onLine");
  }
});

test("METRO-177 a provider gone before the adapter chunk arrives starts no loader", async () => {
  const load = vi.fn<Load>(() => Promise.resolve(loaded));
  const view = mount({ apiKey: "fake-key-for-tests", load });
  ask();
  view.unmount();
  await chunkLoaded();
  await chunkLoaded();
  expect(load).not.toHaveBeenCalled();
});

test("METRO-177 a loader that throws synchronously reads as unavailable and logs nothing", async () => {
  const load = vi.fn<Load>(() => {
    throw new Error("sync failure key=abc");
  });
  mount({ apiKey: "fake-key-for-tests", load });
  ask();
  expect(await screen.findByText("unavailable/no-routes/no-places")).toBeTruthy();
  expect(document.body.textContent).not.toContain("key=abc");
  expect(assertNoUnexpectedConsoleError).not.toThrow();
});
