import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { RELOAD_REGION, setupAppRoutes } from "../test-support/app-routes";
import { allowConsoleError } from "../test-support/console-guard";
import { AppRoutes, loadRouteTable } from "./AppRoutes";
import { ErrorBoundary } from "./error-boundary";

// The Nearby chunk cannot be loaded (offline, a stale hashed name after a deploy): importing it rejects.
vi.mock("./features/nearby/Nearby", () => {
  throw new Error("chunk 404");
});

// Loads the lazy chunks the tests render, with a hook timeout sized for a cold graph (METRO-125, planning#206). The
// route table is one of them: left cold, its import alone outran the first `findBy` on a loaded machine (planning#253).
setupAppRoutes([
  async () => loadRouteTable(),
  () => import("./shell/map/MapLayer"),
  () => import("./shell/SectionNav"),
]);

test("METRO-112 when the Nearby chunk cannot load, the contained reload region shows and the shell's map still does", async () => {
  allowConsoleError("error when mocking a module");
  render(
    <ErrorBoundary>
      <AppRoutes />
    </ErrorBoundary>,
  );
  const region = await screen.findByRole("region", { name: RELOAD_REGION });
  expect(document.activeElement).toBe(region);
  expect(screen.getByRole("button", { name: "Reload the page" })).toBeTruthy();
  // The shell around it still works, and the root fallback did not replace it.
  expect(screen.getByRole("link", { name: "Metro Station Finder, home" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  // The map layer is the shell's (planning#177): it loads and draws without the screen.
  expect(await screen.findByRole("region", { name: "Line map" })).toBeTruthy();
  expect(document.activeElement).toBe(region);
  // The only status was the pending one, and it is gone.
  expect(screen.queryByText("Loading")).toBeNull();
});
