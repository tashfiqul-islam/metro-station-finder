import { act, cleanup, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { allowConsoleError } from "../test-support/console-guard";
import { COLD_GRAPH_MS, preloadLazy, settleImports } from "../test-support/lazy";
import { AppRoutes, loadRouteTable } from "./AppRoutes";
import { ErrorBoundary } from "./error-boundary";
import { navigate } from "./navigation";
import { defineRoute } from "./routes";
import type { AppRoute, RouteTable } from "./routes";

/**
 * planning#259: a navigated screen is drawn in the commit after its import settles. A lazy boundary that showed its
 * fallback is revealed by a React timer 300 ms later (`FALLBACK_THROTTLE_MS`). That timer runs on the real clock: React
 * keeps the `setTimeout` it found when react-dom loaded, which the shared setup file loads before this file can fake
 * timers (planning#276). So the first test is not clock-free. It fails on a drawing through a lazy boundary only while
 * its 20 turns end before that timer, about 290 ms; they take a few milliseconds. With the change it passes at any
 * speed, because it waits on turns, not on time.
 */
function First() {
  return <h1>First screen</h1>;
}
function Other() {
  return <h1>Other screen</h1>;
}
function Slow() {
  return <h1>Slow screen</h1>;
}

const table: RouteTable = [
  defineRoute({
    path: "/",
    title: "First",
    params: {},
    load: () => Promise.resolve({ default: First }),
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
    load: () => Promise.reject<{ default: typeof First }>(new Error("chunk 404")),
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
  await settleImports();
  cleanup();
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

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
  render(<AppRoutes routes={table} />);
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
  const load = vi.fn<() => Promise<{ default: typeof First }>>(() =>
    Promise.reject(new TypeError("offline")),
  );
  render(
    <AppRoutes
      routes={[...table, defineRoute({ path: "/offline", title: "Offline", params: {}, load })]}
    />,
  );
  await screen.findByRole("heading", { level: 1, name: "First screen" });
  await act(async () => {
    navigate("/offline");
  });
  await screen.findByRole("region", {
    name: "This part of the page could not be loaded. Reload the page to try again.",
  });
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
    load: async () => Object.defineProperty({ default: First }, "default", { value: undefined }),
  };
  render(
    <ErrorBoundary>
      <AppRoutes routes={[...table, empty]} />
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
  const { promise: held, resolve } = withResolvers<{ default: typeof Slow }>();
  render(
    <AppRoutes
      routes={[
        ...table,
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
    resolve({ default: Slow });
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
  render(<AppRoutes routes={table} />);
  await screen.findByRole("heading", { level: 1, name: "First screen" });
  goTo("/broken");
  const region = await screen.findByRole("region", {
    name: "This part of the page could not be loaded. Reload the page to try again.",
  });
  expect(document.activeElement).toBe(region);
  expect(screen.getByRole("button", { name: "Reload the page" })).toBeTruthy();
  expect(screen.queryByText("Loading")).toBeNull();
});
