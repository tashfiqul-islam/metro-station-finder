import { act, cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { COLD_GRAPH_MS, preloadLazy } from "../test-support/lazy";
import { AppRoutes, loadRouteTable } from "./AppRoutes";
import { navigate } from "./navigation";
import { defineRoute } from "./routes";
import type { RouteTable } from "./routes";

/**
 * planning#192 review: two route loads that overlap. A rider presses a tab whose screen is still loading, then
 * another tab whose screen is already in. The last navigation wins: its own `h1` takes focus while its screen is
 * shown, and the first screen's load finishing later moves nothing.
 */
function First() {
  return <h1>First screen</h1>;
}
function Slow() {
  return <h1>Slow screen</h1>;
}

interface SlowModule {
  readonly default: () => ReactNode;
}
let release: (module: SlowModule) => void = () => {};

const table: RouteTable = [
  defineRoute({
    path: "/",
    title: "First",
    params: {},
    load: () => Promise.resolve({ default: First }),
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

beforeAll(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  await preloadLazy(
    () => import("./shell/map/MapLayer"),
    () => import("./shell/SectionNav"),
    async () => loadRouteTable(),
  );
}, COLD_GRAPH_MS);
beforeEach(() => {
  window.history.replaceState(null, "", "/");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

/** A stylesheet still in flight, as Vite adds a loading screen's CSS: no `sheet` until it settles. */
function sheetInFlight(): { readonly settle: (event: "load" | "error") => void } {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  Object.defineProperty(link, "sheet", { configurable: true, value: null });
  document.head.append(link);
  return {
    settle: (event) => {
      link.remove();
      link.dispatchEvent(new Event(event));
    },
  };
}

test("planning#192 overlapping loads: the last navigation focuses its own h1 once the loading screen's stylesheet is in, and a late load moves nothing", async () => {
  render(<AppRoutes routes={table} />);
  const first = await screen.findByRole("heading", { level: 1, name: "First screen" });
  await act(async () => {
    navigate("/slow");
  });
  // The slow screen is still loading, and its stylesheet is in flight.
  expect(screen.queryByRole("heading", { level: 1, name: "Slow screen" })).toBeNull();
  const css = sheetInFlight();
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
    release({ default: Slow });
  });
  expect(document.activeElement).toBe(first);
  expect(document.title).toBe("First");
});

test("planning#192 overlapping loads: a sheet that fails still lets focus land, and a navigation before it settles wins", async () => {
  render(<AppRoutes routes={table} />);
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

  // First shown again while a sheet is in flight, then left for the slow screen before the sheet settles: the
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
    release({ default: Slow });
    navigate("/slow");
  });
  const slow = await screen.findByRole("heading", { level: 1, name: "Slow screen" });
  await act(async () => {
    late.settle("load");
  });
  expect(document.activeElement).toBe(slow);
  expect(firstFocused).toBe(0);
});
