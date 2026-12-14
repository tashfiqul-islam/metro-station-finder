import { cleanup, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import { COLD_GRAPH_MS, preloadLazy, settleImports } from "../test-support/lazy";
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
afterEach(async () => {
  await settleImports();
  cleanup();
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

test("planning#207 a first load announces Loading once: the route table's box is silent, the screen's pending status speaks", async () => {
  render(<AppRoutes />);
  expect(screen.getByText("Loading").closest(".lazy")?.tagName).toBe("DIV");
  expect(
    screen.queryAllByRole("status").filter((status) => status.textContent === "Loading"),
  ).toEqual([]);
  // The table has loaded and the screen's pending status replaced the silent box: the same box, now a status.
  expect(await screen.findByRole("navigation", { name: "Sections" })).toBeTruthy();
  const pending = await screen.findByText("Loading", { selector: "output.lazy .lazy__text" });
  expect(pending.closest("output")?.className).toBe("lazy");
  expect(document.querySelectorAll(".lazy")).toHaveLength(1);
});
