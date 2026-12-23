import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { setupAppRoutes } from "../test-support/app-routes";
import { AppRoutes, loadRouteTable } from "./AppRoutes";

// planning#307: the palette launcher is a lazy chunk; here it cannot be loaded (offline, a stale hashed name).
vi.mock("./shell/palette/PaletteLauncher", () => {
  throw new Error("chunk 404 https://example.invalid/assets/PaletteLauncher.js");
});

setupAppRoutes([
  async () => loadRouteTable(),
  () => import("./features/nearby/Nearby"),
  () => import("./shell/map/MapLayer"),
  () => import("./shell/SectionNav"),
  () => import("./shell/OfflineChip"),
]);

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
