import { act, cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { COLD_GRAPH_MS, preloadLazy, settleImports } from "../test-support/lazy";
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
  return (
    <>
      <h1>First screen</h1>
      <button type="button">Elsewhere</button>
    </>
  );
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
afterEach(async () => {
  vi.useRealTimers();
  await settleImports();
  cleanup();
  vi.restoreAllMocks();
  for (const link of document.head.querySelectorAll("[data-test-sheet]")) link.remove();
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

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
  render(<AppRoutes routes={table} />);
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

test("planning#192 review: a stylesheet that failed before the navigation does not hold the focus back", async () => {
  render(<AppRoutes routes={table} />);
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
  render(<AppRoutes routes={table} />);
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
  render(<AppRoutes routes={table} />);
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
