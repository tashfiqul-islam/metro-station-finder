import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";

import { AppRoutes } from "./AppRoutes";
import { line } from "./icons/shapes/line";
import { locate } from "./icons/shapes/locate";
import { settings } from "./icons/shapes/settings";
import { ticket } from "./icons/shapes/ticket";
import { defineRoute } from "./routes";
import type { RouteTable } from "./routes";

/**
 * planning#160: the section nav is built from the route table and drawn only from two routes. The app has one
 * route today, so the four-tab bar of revision 10 is proven here with an injected four-route table (CTO ruling).
 */
const screenOf = (name: string) => () => <h1>{name} screen</h1>;
/** A loader that waits until the test lets it resolve, so the pending state of an unloaded route can be seen. */
let releaseLine: () => void = () => {};
const lineLoad = () =>
  new Promise<{ default: () => ReactElement }>((resolve) => {
    releaseLine = () => {
      resolve({ default: screenOf("Line") });
    };
  });

const four: RouteTable = [
  defineRoute({
    path: "/",
    title: "Nearby title",
    nav: { label: "Nearby", icon: locate },
    params: {},
    load: () => Promise.resolve({ default: screenOf("Nearby") }),
  }),
  defineRoute({
    path: "/route",
    title: "Route and fare",
    nav: { label: "Fare", icon: ticket },
    params: {},
    load: () => Promise.resolve({ default: screenOf("Fare") }),
  }),
  defineRoute({
    path: "/line",
    title: "Line title",
    nav: { label: "Line", icon: line },
    params: {},
    load: lineLoad,
  }),
  defineRoute({
    path: "/settings",
    title: "Settings title",
    nav: { label: "Settings", icon: settings },
    params: {},
    load: () => Promise.resolve({ default: screenOf("Settings") }),
  }),
];

// The section nav and the map layer are lazy chunks (`AppRoutes.tsx`), loaded after the screen. The first `import()`
// of each loads and transforms its module graph, which on a loaded machine outlasts a 1 s `findBy` (planning#206).
// Loading them here, with a hook timeout sized for a cold graph, leaves each test to wait only for the lazy
// boundary to resolve (the same pattern as `AppRoutes.test.tsx`).
const COLD_GRAPH_MS = 30_000;
beforeAll(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  await Promise.all([import("./shell/map/MapLayer"), import("./shell/SectionNav")]);
}, COLD_GRAPH_MS);
beforeEach(() => {
  window.history.replaceState(null, "", "/");
});
afterEach(cleanup);
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

// Revision 10, handoff.md "Breakpoints and layout": "DOM order: header → nav → main." interactions.md "Chrome":
// "Tabs semantics: links with `aria-current="page"` (router links), never `role="tab"`."
test("planning#160 four routes draw a four-link section nav between the header and main, the current one marked", async () => {
  const { container } = render(<AppRoutes routes={four} />);
  const nav = await screen.findByRole("navigation", { name: "Sections" });
  expect([...container.querySelectorAll("header, nav, main")].map((node) => node.tagName)).toEqual([
    "HEADER",
    "NAV",
    "MAIN",
  ]);
  const links = [...nav.querySelectorAll("a")];
  expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
    ["Nearby", "/"],
    ["Fare", "/route"],
    ["Line", "/line"],
    ["Settings", "/settings"],
  ]);
  expect(links.map((link) => link.getAttribute("aria-current"))).toEqual([
    "page",
    null,
    null,
    null,
  ]);
  expect(screen.queryAllByRole("tab")).toHaveLength(0);
  expect(container.querySelector('[role="tablist"], [role="tab"]')).toBeNull();
  // A nav is wanted, so the sheet keeps the tab bar's room.
  expect(container.querySelector(".app")?.classList.contains("app--plain")).toBe(false);
});

test("planning#160 a tab opens its route in the page and moves aria-current to it", async () => {
  render(<AppRoutes routes={four} />);
  await screen.findByRole("heading", { name: "Nearby screen" });
  const fare = await screen.findByRole("link", { name: "Fare" });
  await act(async () => {
    fireEvent.click(fare, { button: 0 });
  });
  expect(await screen.findByRole("heading", { name: "Fare screen" })).toBeTruthy();
  expect(window.location.pathname).toBe("/route");
  expect(fare.getAttribute("aria-current")).toBe("page");
  expect(screen.getByRole("link", { name: "Nearby" }).hasAttribute("aria-current")).toBe(false);
});

// interactions.md "Bottom sheet", snap rules by event: "opening a tab from peek → half".
test("planning#160 opening a tab from a peeking sheet opens it to half", async () => {
  const { container } = render(<AppRoutes routes={four} />);
  await screen.findByRole("heading", { name: "Nearby screen" });
  const app = container.querySelector(".app");
  fireEvent.click(screen.getByRole("button", { name: "Make panel smaller" }));
  expect(app?.getAttribute("data-snap")).toBe("peek");
  const settingsTab = await screen.findByRole("link", { name: "Settings" });
  await act(async () => {
    fireEvent.click(settingsTab, { button: 0 });
  });
  await screen.findByRole("heading", { name: "Settings screen" });
  expect(app?.getAttribute("data-snap")).toBe("half");
});

// CTO note on planning#160: the first visit to a route whose chunk is not loaded must announce once, not the
// pending "Loading" status and the route status both.
test("planning#160 a navigation to an unloaded route announces once: the route status, not the pending text", async () => {
  render(<AppRoutes routes={four} />);
  await screen.findByRole("heading", { name: "Nearby screen" });
  const lineTab = await screen.findByRole("link", { name: "Line" });
  await act(async () => {
    fireEvent.click(lineTab, { button: 0 });
  });
  // The pending text is on screen, but not in a live region.
  const pending = screen.getByText("Loading");
  expect(pending.closest("output, [role='status'], [aria-live]")).toBeNull();
  expect(document.querySelector("output.route-status")?.textContent).toBe("Line title");
  const live = [...document.querySelectorAll("output, [role='status'], [aria-live]")]
    .map((node) => node.textContent ?? "")
    .filter((text) => text !== "" && !text.startsWith("Panel "));
  expect(live).toEqual(["Line title"]);
  await act(async () => {
    releaseLine();
  });
  expect(await screen.findByRole("heading", { name: "Line screen" })).toBeTruthy();
});

test("planning#160 one route draws no section nav and the sheet takes the plain geometry", async () => {
  const { container } = render(<AppRoutes routes={[four[0]]} />);
  await screen.findByRole("heading", { name: "Nearby screen" });
  expect(screen.queryByRole("navigation")).toBeNull();
  expect(container.querySelector(".app")?.classList.contains("app--plain")).toBe(true);
});

// CTO ruling on planning#160: `nav` is optional; a route without it (Station detail, a later ticket) is no tab.
test("planning#160 a route without nav is no tab, and two routes with only one tab draw no nav", async () => {
  const station = defineRoute({
    path: "/station",
    title: "Station title",
    params: {},
    load: () => Promise.resolve({ default: screenOf("Station") }),
  });
  render(<AppRoutes routes={[...four, station]} />);
  const nav = await screen.findByRole("navigation", { name: "Sections" });
  expect([...nav.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toEqual([
    "/",
    "/route",
    "/line",
    "/settings",
  ]);
  cleanup();
  const { container } = render(<AppRoutes routes={[four[0], station]} />);
  await screen.findByRole("heading", { name: "Nearby screen" });
  expect(screen.queryByRole("navigation")).toBeNull();
  expect(container.querySelector(".app")?.classList.contains("app--plain")).toBe(true);
});
