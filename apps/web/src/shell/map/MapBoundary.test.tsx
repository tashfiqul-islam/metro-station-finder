import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import { allowConsoleError } from "../../../test-support/console-guard";
import { COLD_GRAPH_MS } from "../../../test-support/lazy";
import { settleShell } from "../../../test-support/shell";
import { ErrorBoundary } from "../../error-boundary";
import Nearby from "../../features/nearby/Nearby";
import { AppShell } from "../AppShell";
import { MapBoundary } from "./MapBoundary";
import MapLayer from "./MapLayer";
import { NO_OVERLAY } from "./overlay";
import { MapOverlayContext } from "./overlay-context";
import type { MapOverlay } from "./overlay-context";

// The map throws while it renders (a bug, not a failed load).
vi.mock("./LineMap", () => ({
  LineMap: (): never => {
    throw new Error("map render failed at 23.8,90.4");
  },
}));

beforeAll(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  await settleShell();
}, COLD_GRAPH_MS);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

function Boom(): never {
  throw new Error("boom");
}

function Harness() {
  return (
    <ErrorBoundary>
      <AppShell map={<MapLayer overlay={NO_OVERLAY} />}>
        <MapOverlayContext value={vi.fn<(overlay: MapOverlay) => void>()}>
          <Nearby />
        </MapOverlayContext>
      </AppShell>
    </ErrorBoundary>
  );
}

test("METRO-112 a render error in the line map is contained in the map frame: a fixed message and Reload, the page keeps working, no error text", () => {
  allowConsoleError("Error: map render failed");
  render(<Harness />);
  const alert = document.querySelector<HTMLElement>(".map-failed");
  if (alert === null) throw new Error("no map failure region");
  expect(alert.getAttribute("role")).toBe("alert");
  expect(alert.closest(".app__map-frame")).not.toBeNull();
  expect(alert.textContent).toContain(
    "The line map could not be shown. The rest of the page still works.",
  );
  expect(alert.textContent).not.toContain("23.8");
  expect(document.body.textContent).not.toContain("map render failed");
  expect(screen.getByRole("button", { name: "Reload the page" })).toBeTruthy();
  // Not the root fallback: the page and the picker are still there and usable.
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  expect(screen.getByRole("heading", { level: 1, name: "Nearest Metro station" })).toBeTruthy();
  const box = screen.getByRole("combobox", { name: "Search a place or station" });
  fireEvent.change(box, { target: { value: "farm" } });
  fireEvent.keyDown(box, { key: "Enter" });
  expect(screen.getByRole("heading", { level: 2, name: "Farmgate" })).toBeTruthy();
});

test("METRO-112 the map failure region reloads the page through its button", () => {
  allowConsoleError("Error: boom");
  const reload = vi.fn<() => void>();
  render(
    <MapBoundary reload={reload}>
      <Boom />
    </MapBoundary>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Reload the page" }));
  expect(reload).toHaveBeenCalledTimes(1);
});

test("METRO-112 the default reload is window.location.reload", () => {
  allowConsoleError("Error: boom");
  const reload = vi.fn<() => void>();
  vi.stubGlobal("location", { reload });
  try {
    render(
      <MapBoundary>
        <Boom />
      </MapBoundary>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Reload the page" }));
    expect(reload).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("METRO-112 a map that renders shows its children and no failure region", () => {
  render(
    <MapBoundary>
      <p>fine</p>
    </MapBoundary>,
  );
  expect(screen.getByText("fine")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});
