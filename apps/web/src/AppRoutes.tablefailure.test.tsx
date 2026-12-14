import { cleanup, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import { COLD_GRAPH_MS, preloadLazy } from "../test-support/lazy";
import { AppRoutes } from "./AppRoutes";
import { ErrorBoundary } from "./error-boundary";

// The app's route table chunk cannot be loaded (offline, a stale hashed name after a deploy): importing it rejects.
vi.mock("./routes", () => {
  throw new Error("chunk 404");
});

// Loads the lazy chunks the tests render, with a hook timeout sized for a cold graph (METRO-125, planning#206).
beforeAll(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  await preloadLazy(() => import("./shell/map/MapLayer"));
}, COLD_GRAPH_MS);
afterEach(cleanup);
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

test("planning#207 when the route table chunk cannot load, the contained reload region shows in the shell", async () => {
  vi.spyOn(console, "error").mockImplementation(vi.fn());
  render(
    <ErrorBoundary>
      <AppRoutes />
    </ErrorBoundary>,
  );
  // The route's pending state first, as for a screen; the shell is already drawn, with room for the nav.
  expect(screen.getByText("Loading").closest("output")?.className).toBe("lazy");
  expect(document.querySelector(".app")?.className).toBe("app");
  const region = await screen.findByRole("region", {
    name: "This part of the page could not be loaded. Reload the page to try again.",
  });
  expect(document.activeElement).toBe(region);
  expect(screen.getByRole("button", { name: "Reload the page" })).toBeTruthy();
  // The shell around it still works, the root fallback did not replace it, and no nav was drawn without a table.
  expect(screen.getByRole("link", { name: "Metro Station Finder, home" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  expect(screen.queryByRole("navigation", { name: "Sections" })).toBeNull();
  expect(await screen.findByRole("region", { name: "Line map" })).toBeTruthy();
  expect(document.activeElement).toBe(region);
});
