import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useContext, useState } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, test, vi } from "vitest";

import { knownStation, mapDesc, popTo, setupAppRoutes } from "../test-support/app-routes";
import { allowConsoleError } from "../test-support/console-guard";
import { AppRoutes } from "./AppRoutes";
import { ErrorBoundary } from "./error-boundary";
import { line } from "./icons/shapes/line";
import { locate } from "./icons/shapes/locate";
import { settings } from "./icons/shapes/settings";
import { ticket } from "./icons/shapes/ticket";
import { rootErrorOptions } from "./report-error";
import { defineRoute } from "./routes";
import type { RouteTable } from "./routes";
import { NO_OVERLAY, useMapOverlay } from "./shell/map/overlay";
import type { MapOverlay } from "./shell/map/overlay";
import { MapOverlayContext } from "./shell/map/overlay-context";

/**
 * The route table and the shell it draws, with injected tables (planning#341 folded two files into this one): lazy
 * chunks per route, deep links, load and render failures and each screen's map overlay (METRO-159, METRO-177), then
 * the section nav built from the table (planning#160).
 */
setupAppRoutes([() => import("./shell/map/MapLayer"), () => import("./shell/SectionNav")]);
beforeEach(() => {
  window.history.replaceState(null, "", "/");
  loadFirst.mockClear();
  loadSecond.mockClear();
});

// The route table (METRO-159) and each screen's map overlay (METRO-177).

const FIRST_OVERLAY: MapOverlay = {
  highlighted: [knownStation("pallabi")],
  position: null,
  trip: null,
  walk: null,
};

function First() {
  const [marked, setMarked] = useState(false);
  useMapOverlay(marked ? FIRST_OVERLAY : NO_OVERLAY);
  return (
    <>
      <h1>First screen</h1>
      <button
        type="button"
        onClick={() => {
          setMarked(true);
        }}
      >
        Show map
      </button>
    </>
  );
}
function Second() {
  return <h1>Second screen</h1>;
}
function Broken(): never {
  throw new TypeError("render failed");
}

const loadFirst = vi.fn<() => Promise<{ default: typeof First }>>(() =>
  Promise.resolve({ default: First }),
);
const loadSecond = vi.fn<() => Promise<{ default: typeof Second }>>(() =>
  Promise.resolve({ default: Second }),
);
const one: RouteTable = [defineRoute({ path: "/", title: "First", params: {}, load: loadFirst })];
const two: RouteTable = [
  ...one,
  defineRoute({ path: "/second", title: "Second", params: {}, load: loadSecond }),
];

const settle = () => act(async () => {});
/** Back and Forward to an entry already in the history. */
const goTo = async (path: string): Promise<void> => popTo(path, "replace");

test("METRO-159 AC1 a table with one entry loads one chunk and keeps the plain shell", async () => {
  render(<AppRoutes routes={one} />);
  expect(await screen.findByRole("heading", { name: "First screen" })).toBeTruthy();
  expect(loadFirst).toHaveBeenCalledTimes(1);
  expect(loadSecond).not.toHaveBeenCalled();
  expect(document.querySelector(".app")?.classList.contains("app--plain")).toBe(true);
});

test("METRO-159 AC1 a second entry adds a second lazy chunk that is fetched only when its route shows, with no other file edited", async () => {
  render(<AppRoutes routes={two} />);
  await screen.findByRole("heading", { name: "First screen" });
  expect(loadSecond).not.toHaveBeenCalled();
  await goTo("/second");
  expect(await screen.findByRole("heading", { name: "Second screen" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "First screen" })).toBeNull();
  expect(loadSecond).toHaveBeenCalledTimes(1);
});

test("METRO-159 a deep link opens its route, Back returns, and an unknown path shows the first route", async () => {
  window.history.replaceState(null, "", "/second/");
  render(<AppRoutes routes={two} />);
  expect(await screen.findByRole("heading", { name: "Second screen" })).toBeTruthy();
  await goTo("/nowhere");
  expect(await screen.findByRole("heading", { name: "First screen" })).toBeTruthy();
});

test("METRO-177 a screen's overlay is drawn on its own route only; the map itself stays", async () => {
  render(<AppRoutes routes={two} />);
  const show = await screen.findByRole("button", { name: "Show map" });
  await screen.findByRole("region", { name: "Line map" });
  expect(mapDesc()).not.toContain("Highlighted");
  await act(async () => {
    show.click();
  });
  expect(mapDesc()).toContain("Highlighted: Pallabi.");
  await goTo("/second");
  await screen.findByRole("heading", { name: "Second screen" });
  // A route that sets no overlay draws none, on the same map.
  expect(mapDesc()).not.toContain("Highlighted");
  expect(document.querySelector(".app__map-frame")).not.toBeNull();
  await goTo("/");
  await screen.findByRole("heading", { name: "First screen" });
  // The kept screen's overlay is drawn again when it is shown.
  expect(mapDesc()).toContain("Highlighted: Pallabi.");
});

test("METRO-177 a screen outside AppRoutes that sets an overlay fails visibly", () => {
  allowConsoleError("Error: useMapOverlay needs AppRoutes");
  render(
    <ErrorBoundary>
      <First />
    </ErrorBoundary>,
  );
  expect(screen.getByRole("alert").textContent).toContain("Something went wrong");
});

test("METRO-159 AC3 a route whose loader rejects shows the failure with focus on its container", async () => {
  allowConsoleError("TypeError: offline");
  const failing: RouteTable = [
    ...one,
    defineRoute({
      path: "/second",
      title: "Second",
      params: {},
      load: () => Promise.reject<{ default: typeof Second }>(new TypeError("offline")),
    }),
  ];
  window.history.replaceState(null, "", "/second");
  render(
    <ErrorBoundary>
      <AppRoutes routes={failing} />
    </ErrorBoundary>,
  );
  const region = await screen.findByRole("region", {
    name: "This part of the page could not be loaded. Reload the page to try again.",
  });
  expect(document.activeElement).toBe(region);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("button", { name: "Reload the page" })).toBeTruthy();
});

test("METRO-159 AC4 a screen's own render error reaches the root error boundary exactly once", async () => {
  const errors = allowConsoleError("Render error: ");
  const broken: RouteTable = [
    defineRoute({
      path: "/",
      title: "Broken",
      params: {},
      load: () => Promise.resolve({ default: Broken }),
    }),
  ];
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host, rootErrorOptions);
  await act(async () => {
    root.render(
      <ErrorBoundary>
        <AppRoutes routes={broken} />
      </ErrorBoundary>,
    );
  });
  // Every import the render started (the screen and the shell's lazy parts) settles inside act (planning#237).
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Something went wrong");
  expect(host.textContent).not.toContain("could not be loaded");
  expect(errors).toEqual([["Render error: TypeError"]]);
  await act(async () => {
    root.unmount();
  });
  host.remove();
});

/** A screen whose handler calls the overlay setter it currently holds, as a late callback would while hidden. */
function Leaky() {
  const set = useContext(MapOverlayContext);
  return (
    <>
      <h1>First screen</h1>
      <button type="button" onClick={() => set?.(FIRST_OVERLAY)}>
        Mark late
      </button>
    </>
  );
}

test("METRO-177 a hidden screen's setter, called while another route shows, never draws on the shown route's map", async () => {
  const table: RouteTable = [
    defineRoute({
      path: "/",
      title: "First",
      params: {},
      load: () => Promise.resolve({ default: Leaky }),
    }),
    defineRoute({ path: "/second", title: "Second", params: {}, load: loadSecond }),
  ];
  render(<AppRoutes routes={table} />);
  await screen.findByRole("heading", { name: "First screen" });
  await screen.findByRole("region", { name: "Line map" });
  await goTo("/second");
  await screen.findByRole("heading", { name: "Second screen" });
  await settle();

  // The first screen is hidden (kept), and its handler runs anyway, with the setter it holds now.
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Mark late", hidden: true }));
  });
  expect(mapDesc()).not.toContain("Highlighted");
  await goTo("/");
  await screen.findByRole("heading", { name: "First screen" });
  // It was kept for the hidden route's own path, and is drawn once that route shows.
  expect(mapDesc()).toContain("Highlighted: Pallabi.");
});

// The section nav (planning#160).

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
