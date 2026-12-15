import { act, cleanup, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";

import { allowConsoleError } from "../test-support/console-guard";
import { COLD_GRAPH_MS, preloadLazy, settleImports } from "../test-support/lazy";
import { AppRoutes, loadRouteTable } from "./AppRoutes";
import { defineRoute } from "./routes";
import type { RouteTable } from "./routes";

/**
 * planning#259: a navigated screen is drawn in the commit after its import settles. A lazy boundary that showed its
 * fallback is revealed by a React timer 300 ms later (`FALLBACK_THROTTLE_MS`), so a screen drawn through one is not
 * on the page after any number of turns of the event loop that run no timer.
 */
function First() {
  return <h1>First screen</h1>;
}
function Other() {
  return <h1>Other screen</h1>;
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

/** One turn of the event loop that runs no timer: React's scheduler and every promise settle in such turns. */
const turn = async (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

/** Back and Forward: the browser changes the URL, then fires `popstate`. */
const goTo = (path: string): void => {
  act(() => {
    window.history.pushState(null, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
};

test("planning#259 a navigation to a screen whose chunk is in draws it before any timer runs", async () => {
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
