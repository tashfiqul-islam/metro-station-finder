import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { allowConsoleError } from "../test-support/console-guard";
import { settleImports } from "../test-support/lazy";
import { AppRoutes } from "./AppRoutes";
import { ErrorBoundary } from "./error-boundary";
import { navigate } from "./navigation";
import type { RouteTable } from "./routes";

// The map layer's chunk cannot be fetched (offline, a stale hashed name after a deploy). The test decides when the
// failure arrives, so it lands while a screen's `h1` has focus.
const gate = vi.hoisted(() => {
  const handle: { open?: () => void } = {};
  const promise = new Promise<void>((resolve) => {
    handle.open = resolve;
  });
  return { promise, handle };
});
vi.mock("./shell/map/MapLayer", async () => {
  await gate.promise;
  throw new Error("chunk 404 https://example.invalid/assets/MapLayer.js");
});

function First() {
  return <h1>First screen</h1>;
}
function Second() {
  return <h1>Second screen</h1>;
}

const table: RouteTable = [
  {
    path: "/",
    title: "First",
    accepts: (search) => search === "",
    load: () => Promise.resolve({ default: First }),
  },
  {
    path: "/second",
    title: "Second",
    accepts: (search) => search === "",
    load: () => Promise.resolve({ default: Second }),
  },
];

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
beforeEach(() => {
  window.history.replaceState(null, "", "/");
});
afterEach(async () => {
  await settleImports();
  cleanup();
  vi.restoreAllMocks();
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

test("METRO-177 a map layer chunk that fails shows its failure without taking focus from the screen's h1, as a polite status", async () => {
  allowConsoleError("error when mocking a module");
  render(
    <ErrorBoundary>
      <AppRoutes routes={table} />
    </ErrorBoundary>,
  );
  await screen.findByRole("heading", { level: 1, name: "First screen" });
  await act(async () => {
    navigate("/second");
  });
  const heading = await screen.findByRole("heading", { level: 1, name: "Second screen" });
  expect(document.activeElement).toBe(heading);

  await act(async () => {
    gate.handle.open?.();
    await vi.dynamicImportSettled();
  });
  const failure = await screen.findByText(
    "This part of the page could not be loaded. Reload the page to try again.",
  );
  // Secondary to the screen: announced politely once, and focus stays where the navigation put it.
  const map = failure.closest<HTMLElement>(".app__map");
  if (map === null) throw new Error("the failure is not in the map frame");
  expect(within(map).getByRole("status")).toBe(failure);
  expect(document.activeElement).toBe(heading);
  // The screen itself still works, and the root fallback did not replace the page.
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
});
