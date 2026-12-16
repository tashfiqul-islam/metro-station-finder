import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import { COLD_GRAPH_MS, preloadLazy, settleImports } from "../test-support/lazy";
import { AppRoutes, loadRouteTable } from "./AppRoutes";

// planning#307: the palette launcher is a lazy chunk; here it cannot be loaded (offline, a stale hashed name).
vi.mock("./shell/palette/PaletteLauncher", () => {
  throw new Error("chunk 404 https://example.invalid/assets/PaletteLauncher.js");
});

beforeAll(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  await preloadLazy(
    async () => loadRouteTable(),
    () => import("./features/nearby/Nearby"),
    () => import("./shell/map/MapLayer"),
    () => import("./shell/SectionNav"),
    () => import("./shell/OfflineChip"),
  );
}, COLD_GRAPH_MS);
afterEach(async () => {
  await settleImports();
  cleanup();
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

test("planning#307 a palette launcher that cannot load draws nothing in the header, and the rest of the shell works", async () => {
  render(<AppRoutes />);
  await screen.findByRole("heading", { level: 1, name: "Nearest Metro station" });
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  const header = screen.getByRole("group", { name: "App controls" });
  // Quiet, like the offline chip: no failure region, no Reload button, no trigger, and never the error's text.
  expect(header.querySelector(".lazy")).toBeNull();
  expect(screen.queryByRole("button", { name: "Reload the page" })).toBeNull();
  expect(screen.queryByRole("button", { name: /Search stations and actions/u })).toBeNull();
  expect(document.body.textContent).not.toContain("example.invalid");
  const theme = screen.getByRole("button", { name: /^Theme:/u });
  await act(async () => {
    fireEvent.keyDown(theme, { key: "k", ctrlKey: true });
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(await screen.findByRole("navigation", { name: "Sections" })).toBeTruthy();
});
