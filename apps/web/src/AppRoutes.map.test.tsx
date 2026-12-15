import { cleanup, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";

import { COLD_GRAPH_MS, preloadLazy, settleImports } from "../test-support/lazy";
import { AppRoutes } from "./AppRoutes";

// Loads the lazy chunks the tests render, with a hook timeout sized for a cold graph (METRO-125, planning#206).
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

// A file of its own: `AppRoutes.test.tsx` checks the pending state of the slice, which a loaded chunk would hide.
test("METRO-111 the shell's map slot shows the line map", async () => {
  render(<AppRoutes />);
  const list = await screen.findByRole("list", { name: "Stations on MRT Line 6, north to south" });
  expect(list.querySelectorAll("li")).toHaveLength(16);
  // The control for the failure test: once the screen has loaded, the map frame and its region exist.
  expect(document.querySelector(".app__map-frame")).not.toBeNull();
  expect(screen.getByRole("region", { name: "Line map" })).toBeTruthy();
});
