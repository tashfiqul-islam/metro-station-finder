import { cleanup, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import { COLD_GRAPH_MS, preloadLazy } from "../test-support/lazy";
import { AppRoutes, loadRouteTable } from "./AppRoutes";

// The Nearby chunk never arrives, so the screen's own pending state stays on the page.
vi.mock("./features/nearby/Nearby", () => new Promise(() => null));

// Loads the lazy chunks the tests render, with a hook timeout sized for a cold graph (METRO-125, planning#206).
beforeAll(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  await preloadLazy(
    async () => loadRouteTable(),
    () => import("./shell/map/MapLayer"),
    () => import("./shell/SectionNav"),
  );
}, COLD_GRAPH_MS);
afterEach(cleanup);
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

test("planning#207 a first load announces Loading once: the route table's status speaks, the screen's after it is quiet", async () => {
  render(<AppRoutes />);
  expect(screen.getByText("Loading").closest("output")?.className).toBe("lazy");
  // The table has loaded and the screen's pending box replaced the table's: the same box, with no status role.
  expect(await screen.findByRole("navigation", { name: "Sections" })).toBeTruthy();
  const pending = screen.getByText("Loading").closest(".lazy");
  expect(pending?.tagName).toBe("DIV");
  expect(
    screen.queryAllByRole("status").filter((status) => status.textContent === "Loading"),
  ).toEqual([]);
});
