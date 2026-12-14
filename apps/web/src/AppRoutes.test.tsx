import { cleanup, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";

import { COLD_GRAPH_MS, preloadLazy, settleImports } from "../test-support/lazy";
import { AppRoutes } from "./AppRoutes";

// Loads the lazy chunks the tests render, with a hook timeout sized for a cold graph (METRO-125, planning#206).
// The pending status below is still seen first: the lazy boundary has not rendered yet, and a loaded module does
// not make it resolve at once.
beforeAll(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  await preloadLazy(
    () => import("./features/nearby/Nearby"),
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

test("METRO-93 the app renders the nearest-station slice with the real adapter and no key", async () => {
  render(<AppRoutes />);
  // The slice is a lazy chunk (ADR-0021): a fixed pending box first, then the slice inside the shell. The route
  // table's box is silent and the screen's is the one status (planning#207); the map beside it is silent too.
  expect(screen.getByText("Loading").closest(".lazy")).not.toBeNull();
  expect(
    await screen.findByRole("heading", { level: 1, name: "Nearest Metro station" }),
  ).toBeTruthy();
  // No build-time key in tests: the visible "maps unavailable" state, and nothing loads from Google.
  expect(
    screen.getByText(/Place search is unavailable right now/u).closest("output"),
  ).not.toBeNull();
  expect(screen.queryByText("Search for a place")).toBeNull();
  // One main landmark (the shell's panel) holds the slice.
  expect(screen.getAllByRole("main")).toHaveLength(1);
  expect(screen.getByRole("main").contains(screen.getByRole("heading", { level: 1 }))).toBe(true);
});
