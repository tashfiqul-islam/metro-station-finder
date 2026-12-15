import { act, cleanup, render, screen } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";

import { COLD_GRAPH_MS, preloadLazy, settleImports } from "../test-support/lazy";
import { AppRoutes, loadRouteTable } from "./AppRoutes";
import { defineRoute, stationParam } from "./routes";
import type { ParamValues, RouteTable, ScreenProps } from "./routes";

/**
 * planning#280: `AppRoutes` drops a refused query with `navigate(path, { replace: true })` in an effect. A commit React
 * does not render synchronously (the first one, or the one after the route table chunk loads) leaves that effect
 * pending for a later task. A Back that lands first makes a synchronous re-render, and React runs the pending effect
 * before it, with the URL the commit read. The effect must not write that URL over the entry Back landed on.
 */
const tripParams = { from: stationParam };

function Home() {
  return <h1>Home screen</h1>;
}
function Trip({ params }: ScreenProps<ParamValues<typeof tripParams>>) {
  return <h1>Trip from {params.from ?? "none"}</h1>;
}

const table: RouteTable = [
  defineRoute({
    path: "/",
    title: "Home",
    params: {},
    load: () => Promise.resolve({ default: Home }),
  }),
  defineRoute({
    path: "/trip",
    title: "Trip",
    params: tripParams,
    load: () => Promise.resolve({ default: Trip }),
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

beforeAll(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  await preloadLazy(
    () => import("./shell/map/MapLayer"),
    () => import("./shell/SectionNav"),
    async () => loadRouteTable(),
  );
}, COLD_GRAPH_MS);
beforeEach(() => {
  window.history.replaceState(null, "", "/trip?from=unknown-stop");
});
afterEach(async () => {
  await settleImports();
  cleanup();
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

test.each([
  ["another route", "/", "Home screen"],
  ["the same route with a query it accepts", "/trip?from=pallabi", "Trip from pallabi"],
])(
  "planning#280 a Back to %s before the refused query's effect runs keeps the entry it landed on",
  async (_, landed, heading) => {
    render(
      <>
        <AppRoutes routes={table} />
        <BackOnCommit to={landed} />
      </>,
    );
    await act(async () => {});
    expect(window.location.pathname + window.location.search).toBe(landed);
    expect(await screen.findByRole("heading", { level: 1, name: heading })).toBeTruthy();
  },
);

test("planning#280 a refused query with no Back between is still dropped in place", async () => {
  render(<AppRoutes routes={table} />);
  expect(await screen.findByRole("heading", { level: 1, name: "Trip from none" })).toBeTruthy();
  expect(window.location.pathname + window.location.search).toBe("/trip");
});
