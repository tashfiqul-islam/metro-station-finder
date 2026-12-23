import { act, render, screen, waitFor } from "@testing-library/react";
import { useLayoutEffect, useState } from "react";
import type { ReactNode } from "react";
import { beforeEach, expect, test, vi } from "vitest";

import {
  RELOAD_REGION,
  go,
  knownStation,
  mapDesc,
  setupAppRoutes,
} from "../test-support/app-routes";
import { allowConsoleError } from "../test-support/console-guard";
import { AppRoutes, loadRouteTable } from "./AppRoutes";
import { ErrorBoundary } from "./error-boundary";
import { navigate } from "./navigation";
import { defineRoute, stationParam } from "./routes";
import type { AppRoute, ParamValues, RouteTable, ScreenProps } from "./routes";
import { useMapOverlay } from "./shell/map/overlay";
import type { MapOverlay } from "./shell/map/overlay";

/**
 * Navigation between the routes of injected tables (planning#341 folded four files into this one): the URL, title,
 * focus and announcement of each arrival (METRO-169), a Back before a refused query's effect (planning#280),
 * overlapping loads (planning#192), and screen imports that are held, slow or fail (planning#259, planning#276).
 */
setupAppRoutes(
  [
    () => import("./shell/map/MapLayer"),
    () => import("./shell/SectionNav"),
    // The route table module, which draws the screens (planning#207), loaded before any test resets the modules: a
    // reset before its first load would give this file's AppRoutes the reset graph's overlay context.
    async () => loadRouteTable(),
  ],
  {
    // Real timers before the imports settle (planning#192); the spies and the test stylesheets go after the cleanup.
    beforeSettle: () => {
      vi.useRealTimers();
    },
    afterCleanup: () => {
      vi.restoreAllMocks();
      for (const link of document.head.querySelectorAll("[data-test-sheet]")) link.remove();
    },
  },
);
beforeEach(() => {
  window.history.replaceState(null, "", "/");
  document.title = "Page title";
});

// URL, title and focus (METRO-169, planning#195).

const tripParams = { from: stationParam };
const HOME_OVERLAY: MapOverlay = {
  highlighted: [knownStation("mirpur-11")],
  position: null,
  trip: null,
  walk: null,
};

function Home() {
  const [typed, setTyped] = useState("");
  useMapOverlay(HOME_OVERLAY);
  return (
    <>
      <h1>Home screen</h1>
      <label>
        Note
        <input value={typed} onChange={(event) => setTyped(event.target.value)} />
      </label>
    </>
  );
}

function Trip({ params }: ScreenProps<ParamValues<typeof tripParams>>) {
  return (
    <>
      <h1>Trip screen</h1>
      <p>From: {params.from ?? "none"}</p>
    </>
  );
}

function Headless() {
  return <p>No heading here</p>;
}

const table: RouteTable = [
  defineRoute({
    path: "/",
    title: "Home title",
    params: {},
    load: () => Promise.resolve({ default: Home }),
  }),
  defineRoute({
    path: "/trip",
    title: "Trip title",
    params: tripParams,
    load: () => Promise.resolve({ default: Trip }),
  }),
];

const status = (): string | null =>
  document.querySelector("output.route-status")?.textContent ?? null;

test("METRO-169 AC1 navigate('/trip?from=<station id>') renders the route with a typed from", async () => {
  render(<AppRoutes routes={table} />);
  await screen.findByRole("heading", { name: "Home screen" });
  await go("/trip?from=mirpur-11");
  expect(await screen.findByText("From: mirpur-11")).toBeTruthy();
  expect(window.location.search).toBe("?from=mirpur-11");
});

test("METRO-169 AC1 an unknown param or a refused value is dropped from the URL and the screen gets none", async () => {
  render(<AppRoutes routes={table} />);
  await screen.findByRole("heading", { name: "Home screen" });
  for (const search of ["?from=mirpur-11&extra=1", "?from=Sample%20Town", "?to=pallabi"]) {
    await go(`/trip${search}`);
    expect(await screen.findByText("From: none"), search).toBeTruthy();
    expect(window.location.pathname + window.location.search, search).toBe("/trip");
  }
});

test("METRO-169 AC1 a deep link with a coordinate-shaped value is dropped from the URL in place", async () => {
  window.history.replaceState(null, "", "/trip?from=12.34%2C56.78");
  const length = window.history.length;
  render(<AppRoutes routes={table} />);
  expect(await screen.findByText("From: none")).toBeTruthy();
  expect(window.location.href).not.toMatch(/12\.34/u);
  expect(window.location.search).toBe("");
  expect(window.history.length).toBe(length);
});

test("METRO-169 AC2 the first load sets the route's title and moves no focus or announcement", async () => {
  window.history.replaceState(null, "", "/trip?from=pallabi");
  // A fresh page: the navigation count lives in the module, and other tests in this file navigate.
  vi.resetModules();
  const { AppRoutes: FirstLoad } = await import("./AppRoutes");
  render(<FirstLoad routes={table} />);
  const heading = await screen.findByRole("heading", { name: "Trip screen" });
  expect(document.title).toBe("Trip title · Metro Station Finder");
  expect(document.activeElement).not.toBe(heading);
  expect(status()).toBe("");
});

test("METRO-169 AC2 after a navigation the title is the route's, focus is on its h1 and the status names it", async () => {
  render(<AppRoutes routes={table} />);
  await screen.findByRole("heading", { name: "Home screen" });
  await go("/trip");
  const trip = await screen.findByRole("heading", { name: "Trip screen" });
  expect(document.title).toBe("Trip title · Metro Station Finder");
  expect(document.activeElement).toBe(trip);
  // Focusable by script, never a Tab stop.
  expect(trip.tabIndex).toBe(-1);
  expect(status()).toBe("Trip title");

  // Back to a kept screen: shown again, so it takes focus again.
  // Back: the browser changes the URL, then fires `popstate`.
  await act(async () => {
    window.history.replaceState(null, "", "/");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  const home = await screen.findByRole("heading", { name: "Home screen" });
  expect(document.title).toBe("Home title · Metro Station Finder");
  expect(document.activeElement).toBe(home);
  expect(status()).toBe("Home title");
});

test("planning#195 a navigation's focus target in the arriving screen takes focus instead of its h1, once", async () => {
  render(<AppRoutes routes={table} />);
  await screen.findByRole("heading", { name: "Home screen" });
  await go("/trip");
  await screen.findByRole("heading", { name: "Trip screen" });
  await act(async () => {
    navigate("/", { focus: "input" });
  });
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Note" }));
  // A target the screen lacks falls back to the h1.
  await act(async () => {
    navigate("/trip", { focus: "input" });
  });
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Trip screen" }));
  // Back never reuses the target of the navigation before it: Home's input is not focused.
  await act(async () => {
    window.history.replaceState(null, "", "/");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Home screen" }));
});

test("METRO-169 AC3 a visited screen keeps its state and its map overlay comes back when it is shown again", async () => {
  render(<AppRoutes routes={table} />);
  const input = await screen.findByRole<HTMLInputElement>("textbox", { name: "Note" });
  await act(async () => {
    input.focus();
    // A controlled input: set the value the way the browser does, then tell React.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "kept");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await waitFor(() => expect(mapDesc()).toContain("Highlighted: Mirpur 11."));
  await go("/trip");
  await screen.findByRole("heading", { name: "Trip screen" });
  // Hidden, not unmounted; and its overlay is not drawn while another screen shows.
  expect(screen.queryByRole("textbox", { name: "Note" })).toBeNull();
  expect(mapDesc()).not.toContain("Highlighted");
  await go("/");
  await screen.findByRole("heading", { name: "Home screen" });
  expect(mapDesc()).toContain("Highlighted: Mirpur 11.");
  expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Note" })).toBe(input);
  expect(input.value).toBe("kept");
});

test("METRO-169 a hidden screen keeps the query it was last shown with", async () => {
  render(<AppRoutes routes={table} />);
  await screen.findByRole("heading", { name: "Home screen" });
  await go("/trip?from=pallabi");
  await screen.findByText("From: pallabi");
  await go("/");
  await screen.findByRole("heading", { name: "Home screen" });
  // Hidden, it still renders the query it was last shown with, not the home screen's.
  expect(screen.getByText("From: pallabi")).toBeTruthy();
  // Shown again, the URL decides.
  await go("/trip");
  expect(await screen.findByText("From: none")).toBeTruthy();
});

test("METRO-169 a routed screen with no h1 fails visibly on arrival", async () => {
  allowConsoleError("Error: A routed screen has no h1");
  const headless: RouteTable = [
    ...table,
    defineRoute({
      path: "/headless",
      title: "Headless",
      params: {},
      load: () => Promise.resolve({ default: Headless }),
    }),
  ];
  render(
    <ErrorBoundary>
      <AppRoutes routes={headless} />
    </ErrorBoundary>,
  );
  await screen.findByRole("heading", { name: "Home screen" });
  await go("/headless");
  expect((await screen.findByRole("alert")).textContent).toContain("Something went wrong");
});

// A Back before a refused query's effect runs (planning#280).

/**
 * planning#280: `AppRoutes` drops a refused query with `navigate(path, { replace: true })` in an effect. A commit React
 * does not render synchronously (the first one, or the one after the route refusedTable chunk loads) leaves that effect
 * pending for a later task. A Back that lands first makes a synchronous re-render, and React runs the pending effect
 * before it, with the URL the commit read. The effect must not write that URL over the entry Back landed on.
 */

function PlainHome() {
  return <h1>PlainHome screen</h1>;
}
function TripFrom({ params }: ScreenProps<ParamValues<typeof tripParams>>) {
  return <h1>TripFrom from {params.from ?? "none"}</h1>;
}

/** Each planning#280 test starts on a URL with a query the route refuses. */
const REFUSED = "/trip?from=unknown-stop";
const refusedTable: RouteTable = [
  defineRoute({
    path: "/",
    title: "PlainHome",
    params: {},
    load: () => Promise.resolve({ default: PlainHome }),
  }),
  defineRoute({
    path: "/trip",
    title: "TripFrom",
    params: tripParams,
    load: () => Promise.resolve({ default: TripFrom }),
  }),
];

/**
 * The browser's Back, landing after the commit and before its passive effects: in the commit's layout phase, which
 * runs before them. Back changes the URL, then fires `popstate`.
 */
function BackOnCommit({ to }: { readonly to: string }) {
  useLayoutEffect(() => {
    window.history.replaceState(null, "", to);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, [to]);
  return null;
}

test.each([
  ["another route", "/", "PlainHome screen"],
  ["the same route with a query it accepts", "/trip?from=pallabi", "TripFrom from pallabi"],
])(
  "planning#280 a Back to %s before the refused query's effect runs keeps the entry it landed on",
  async (_, landed, heading) => {
    window.history.replaceState(null, "", REFUSED);
    render(
      <>
        <AppRoutes routes={refusedTable} />
        <BackOnCommit to={landed} />
      </>,
    );
    await act(async () => {});
    expect(window.location.pathname + window.location.search).toBe(landed);
    expect(await screen.findByRole("heading", { level: 1, name: heading })).toBeTruthy();
  },
);

test("planning#280 a refused query with no Back between is still dropped in place", async () => {
  window.history.replaceState(null, "", REFUSED);
  render(<AppRoutes routes={refusedTable} />);
  expect(await screen.findByRole("heading", { level: 1, name: "TripFrom from none" })).toBeTruthy();
  expect(window.location.pathname + window.location.search).toBe("/trip");
});

// Overlapping loads (planning#192).

/**
 * planning#192 review: two route loads that overlap. A rider presses a tab whose screen is still loading, then
 * another tab whose screen is already in. The last navigation wins: its own `h1` takes focus while its screen is
 * shown, and the first screen's load finishing later moves nothing.
 */
function OverlapFirst() {
  return (
    <>
      <h1>First screen</h1>
      <button type="button">Elsewhere</button>
    </>
  );
}
function OverlapSlow() {
  return <h1>Slow screen</h1>;
}

interface SlowModule {
  readonly default: () => ReactNode;
}
let release: (module: SlowModule) => void = () => {};

const overlapTable: RouteTable = [
  defineRoute({
    path: "/",
    title: "First",
    params: {},
    load: () => Promise.resolve({ default: OverlapFirst }),
  }),
  defineRoute({
    path: "/slow",
    title: "Slow",
    params: {},
    load: () =>
      new Promise<SlowModule>((resolve) => {
        release = resolve;
      }),
  }),
];

/** Focus leaves every element (a module-wide navigation count may have focused a heading on mount). */
function blurAll(): void {
  act(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
}

/**
 * A stylesheet still in flight, as Vite adds a loading screen's CSS: no `sheet` until it settles. It stays in the
 * document either way, as a real one does: loaded with a sheet, failed with none.
 */
function sheetInFlight(): { readonly settle: (event: "load" | "error") => void } {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.dataset["testSheet"] = "";
  Object.defineProperty(link, "sheet", { configurable: true, value: null });
  document.head.append(link);
  return {
    settle: (event) => {
      if (event === "load") {
        // Loaded and applied, as the document lists it (planning#254 waits for a loaded sheet to apply).
        const style = document.createElement("style");
        style.dataset["testSheet"] = "";
        document.head.append(style);
        Object.defineProperty(link, "sheet", { configurable: true, value: style.sheet });
      }
      link.dispatchEvent(new Event(event));
    },
  };
}

test("planning#192 overlapping loads: the last navigation focuses its own h1 once the loading screen's stylesheet is in, and a late load moves nothing", async () => {
  render(<AppRoutes routes={overlapTable} />);
  const first = await screen.findByRole("heading", { level: 1, name: "First screen" });
  await act(async () => {
    navigate("/slow");
  });
  // The slow screen is still loading, and its stylesheet is in flight.
  expect(screen.queryByRole("heading", { level: 1, name: "Slow screen" })).toBeNull();
  const css = sheetInFlight();
  blurAll();
  await act(async () => {
    navigate("/");
  });
  // Not while the sheet is in flight: WebKit would drop a focus given to the still-unstyled screen.
  expect(document.activeElement).not.toBe(first);
  await act(async () => {
    css.settle("load");
  });
  expect(document.activeElement).toBe(first);
  await act(async () => {
    release({ default: OverlapSlow });
  });
  expect(document.activeElement).toBe(first);
  expect(document.title).toBe("First · Metro Station Finder");
});

test("planning#192 overlapping loads: a sheet that fails still lets focus land, and a navigation before it settles wins", async () => {
  render(<AppRoutes routes={overlapTable} />);
  const first = await screen.findByRole("heading", { level: 1, name: "First screen" });
  const failing = sheetInFlight();
  await act(async () => {
    navigate("/slow");
  });
  await act(async () => {
    navigate("/");
  });
  await act(async () => {
    failing.settle("error");
  });
  expect(document.activeElement).toBe(first);

  // OverlapFirst shown again while a sheet is in flight, then left for the slow screen before the sheet settles: the
  // dropped wait never focuses the hidden first screen.
  const late = sheetInFlight();
  await act(async () => {
    navigate("/slow");
  });
  await act(async () => {
    navigate("/");
  });
  let firstFocused = 0;
  first.addEventListener("focus", () => {
    firstFocused += 1;
  });
  await act(async () => {
    release({ default: OverlapSlow });
    navigate("/slow");
  });
  const slow = await screen.findByRole("heading", { level: 1, name: "Slow screen" });
  await act(async () => {
    late.settle("load");
  });
  expect(document.activeElement).toBe(slow);
  expect(firstFocused).toBe(0);
});

test("planning#192 review: a stylesheet that failed before the navigation does not hold the focus back", async () => {
  render(<AppRoutes routes={overlapTable} />);
  const first = await screen.findByRole("heading", { level: 1, name: "First screen" });
  // Failed and still in the document with no sheet, as a blocked or missing stylesheet stays.
  sheetInFlight().settle("error");
  blurAll();
  await act(async () => {
    navigate("/slow");
  });
  await act(async () => {
    navigate("/");
  });
  expect(document.activeElement).toBe(first);
});

test("planning#192 review: a stylesheet that never settles holds the focus back for 1 s at most", async () => {
  render(<AppRoutes routes={overlapTable} />);
  const first = await screen.findByRole("heading", { level: 1, name: "First screen" });
  sheetInFlight();
  blurAll();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await act(async () => {
    navigate("/slow");
  });
  await act(async () => {
    navigate("/");
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(999);
  });
  expect(document.activeElement).not.toBe(first);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(document.activeElement).toBe(first);
});

test("planning#192 review: a focus the rider moves during the wait stays where they put it", async () => {
  render(<AppRoutes routes={overlapTable} />);
  await screen.findByRole("heading", { level: 1, name: "First screen" });
  const css = sheetInFlight();
  await act(async () => {
    navigate("/slow");
  });
  await act(async () => {
    navigate("/");
  });
  const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
  act(() => {
    elsewhere.focus();
  });
  await act(async () => {
    css.settle("load");
  });
  expect(document.activeElement).toBe(elsewhere);
});

// Screen imports that are held, slow or fail (planning#259, planning#276).

/**
 * planning#259: a navigated screen is drawn in the commit after its import settles. A lazy boundary that showed its
 * fallback is revealed by a React timer 300 ms later (`FALLBACK_THROTTLE_MS`). That timer runs on the real clock: React
 * keeps the `setTimeout` it found when react-dom loaded, which the shared setup file loads before this file can fake
 * timers (planning#276). So the first test is not clock-free. It fails on a drawing through a lazy boundary only while
 * its 20 turns end before that timer, about 290 ms; they take a few milliseconds. With the change it passes at any
 * speed, because it waits on turns, not on time.
 */
function Shown() {
  return <h1>First screen</h1>;
}
function Other() {
  return <h1>Other screen</h1>;
}
function Held() {
  return <h1>Slow screen</h1>;
}

const revealTable: RouteTable = [
  defineRoute({
    path: "/",
    title: "First",
    params: {},
    load: () => Promise.resolve({ default: Shown }),
  }),
  defineRoute({
    path: "/other",
    title: "Other",
    params: {},
    load: () => Promise.resolve({ default: Other }),
  }),
  defineRoute({
    path: "/broken",
    title: "Broken",
    params: {},
    load: () => Promise.reject<{ default: typeof Shown }>(new Error("chunk 404")),
  }),
];

/** One turn of the event loop: React's scheduler and every promise settle in such turns; a due timer may run too. */
const turn = async (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

/** A promise and the function that settles it (`Promise.withResolvers` is ES2024, past the project's `lib`). */
function withResolvers<T>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
} {
  const settle: { resolve?: (value: T) => void } = {};
  const promise = new Promise<T>((resolve) => {
    settle.resolve = resolve;
  });
  return { promise, resolve: (value) => settle.resolve?.(value) };
}

/** Back and Forward: the browser changes the URL, then fires `popstate`. */
const goTo = (path: string): void => {
  act(() => {
    window.history.pushState(null, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
};

test("planning#259 a navigation to a screen whose chunk is in draws it before React's 300 ms reveal timer", async () => {
  render(<AppRoutes routes={revealTable} />);
  await screen.findByRole("heading", { level: 1, name: "First screen" });
  // Synchronous act: the navigation renders now; the import settles after it, outside act, as in the browser
  // (inside act React commits a held reveal at once). The act environment is off meanwhile, as Testing Library's
  // own waits turn it off.
  goTo("/other");
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", false);
  try {
    for (let count = 0; count < 20; count += 1) await turn();
  } finally {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  }
  expect(screen.queryByRole("heading", { level: 1, name: "Other screen" })).not.toBeNull();
  expect(document.querySelector(".lazy")).toBeNull();
});

test("planning#276 a failed screen import is requested once: the failure region reuses its rejection", async () => {
  allowConsoleError("TypeError: offline");
  const load = vi.fn<() => Promise<{ default: typeof Shown }>>(() =>
    Promise.reject(new TypeError("offline")),
  );
  render(
    <AppRoutes
      routes={[
        ...revealTable,
        defineRoute({ path: "/offline", title: "Offline", params: {}, load }),
      ]}
    />,
  );
  await screen.findByRole("heading", { level: 1, name: "First screen" });
  await act(async () => {
    navigate("/offline");
  });
  await screen.findByRole("region", { name: RELOAD_REGION });
  expect(load).toHaveBeenCalledTimes(1);
});

test("planning#276 a screen module with no default export reaches the root error boundary, not Loading", async () => {
  allowConsoleError("TypeError: A lazy feature's module has no default export");
  // Built by hand: `defineRoute` always gives its own default, so only a raw route can lack one.
  const empty: AppRoute = {
    path: "/empty",
    title: "Empty",
    accepts: () => true,
    // Typed as a module with a default, as a broken chunk is; its default is undefined at run time.
    load: async () => Object.defineProperty({ default: Shown }, "default", { value: undefined }),
  };
  render(
    <ErrorBoundary>
      <AppRoutes routes={[...revealTable, empty]} />
    </ErrorBoundary>,
  );
  await screen.findByRole("heading", { level: 1, name: "First screen" });
  await act(async () => {
    navigate("/empty");
  });
  expect((await screen.findByRole("alert")).textContent).toContain("Something went wrong");
  expect(screen.queryByText("Loading")).toBeNull();
});

test("planning#276 a navigation while a screen's import is pending keeps focus where it went; the screen draws later", async () => {
  const { promise: held, resolve } = withResolvers<{ default: typeof Held }>();
  render(
    <AppRoutes
      routes={[
        ...revealTable,
        defineRoute({ path: "/slow", title: "Slow", params: {}, load: async () => held }),
      ]}
    />,
  );
  await screen.findByRole("heading", { level: 1, name: "First screen" });
  await act(async () => {
    navigate("/slow");
  });
  await act(async () => {
    navigate("/other");
  });
  const other = await screen.findByRole("heading", { level: 1, name: "Other screen" });
  expect(document.activeElement).toBe(other);
  await act(async () => {
    resolve({ default: Held });
    await held;
  });
  expect(document.activeElement).toBe(other);
  await act(async () => {
    navigate("/slow");
  });
  const slow = await screen.findByRole("heading", { level: 1, name: "Slow screen" });
  expect(document.activeElement).toBe(slow);
  expect(screen.queryByText("Loading")).toBeNull();
});

test("planning#259 a screen whose import fails after a navigation shows the failure region, which takes focus", async () => {
  allowConsoleError("Error: chunk 404");
  render(<AppRoutes routes={revealTable} />);
  await screen.findByRole("heading", { level: 1, name: "First screen" });
  goTo("/broken");
  const region = await screen.findByRole("region", { name: RELOAD_REGION });
  expect(document.activeElement).toBe(region);
  expect(screen.getByRole("button", { name: "Reload the page" })).toBeTruthy();
  expect(screen.queryByText("Loading")).toBeNull();
});
