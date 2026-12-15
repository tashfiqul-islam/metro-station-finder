import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { COLD_GRAPH_MS, preloadLazy, settleImports } from "../test-support/lazy";
import { stubMatchMedia } from "../test-support/match-media";
import { AppRoutes } from "./AppRoutes";
import { locate } from "./icons/shapes/locate";
import { navigate } from "./navigation";
import { defineRoute, routes } from "./routes";
import type { RouteTable } from "./routes";

// Loads the lazy chunks the tests render, with a hook timeout sized for a cold graph (METRO-125, planning#206).
// The real Settings route beside a light home screen.
beforeAll(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  await preloadLazy(
    () => import("./features/settings/SettingsScreen"),
    () => import("./shell/map/MapLayer"),
    () => import("./shell/SectionNav"),
  );
}, COLD_GRAPH_MS);
beforeEach(() => {
  window.history.replaceState(null, "", "/");
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
  stubMatchMedia(() => false);
});
afterEach(async () => {
  await settleImports();
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

const settingsRoute = routes.find(({ path }) => path === "/settings");
if (settingsRoute === undefined) throw new Error("the app has no Settings route");
const table: RouteTable = [
  defineRoute({
    path: "/",
    title: "Home",
    nav: { label: "Nearby", icon: locate },
    params: {},
    load: () => Promise.resolve({ default: () => <h1>Home screen</h1> }),
  }),
  settingsRoute,
];

const go = async (to: string): Promise<void> => {
  await act(async () => {
    navigate(to);
  });
};
const themeRadio = (name: string) =>
  within(screen.getByRole("group", { name: "Theme" })).getByRole<HTMLInputElement>("radio", {
    name,
  });

test("planning#193 Settings is a routed screen at /settings with its title and a Settings tab", async () => {
  window.history.replaceState(null, "", "/settings");
  render(<AppRoutes routes={table} />);
  await screen.findByRole("heading", { level: 1, name: "Settings" });
  expect(document.title).toContain("Settings");
  const nav = await screen.findByRole("navigation");
  expect(within(nav).getByRole("link", { name: "Settings" }).getAttribute("aria-current")).toBe(
    "page",
  );
});

test("planning#193 AC2 a header press while Settings is kept hidden shows on the radio group when it returns", async () => {
  window.history.replaceState(null, "", "/settings");
  render(<AppRoutes routes={table} />);
  await screen.findByRole("heading", { level: 1, name: "Settings" });
  const system = themeRadio("System");
  expect(system.checked).toBe(true);

  await go("/");
  await screen.findByRole("heading", { level: 1, name: "Home screen" });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Theme: System. Switch to Light" }));
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Theme: Light. Switch to Dark" }));
  });

  await go("/settings");
  await screen.findByRole("heading", { level: 1, name: "Settings" });
  // The same screen, kept: its System radio is the element seen before, and Dark is now the checked one.
  expect(themeRadio("System")).toBe(system);
  expect(themeRadio("Dark").checked).toBe(true);
  expect(system.checked).toBe(false);
});
