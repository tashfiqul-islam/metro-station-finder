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
 * The route table and the shell it draws, with injected tables: lazy chunks per route, deep links, load and render
 * failures, each screen's map overlay, and the section nav built from the table.
 */
setupAppRoutes([() => import("./shell/map/MapLayer"), () => import("./shell/SectionNav")]);
beforeEach(() => {
  window.history.replaceState(null, "", "/");
  loadFirst.mockClear();
  loadSecond.mockClear();
});

// The route table and each screen's map overlay.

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

test("a table with one entry loads one chunk and keeps the plain shell", async () => {
  render(<AppRoutes routes={one} />);
  expect(await screen.findByRole("heading", { name: "First screen" })).toBeTruthy();
  expect(loadFirst).toHaveBeenCalledTimes(1);
  expect(loadSecond).not.toHaveBeenCalled();
  expect(document.querySelector(".app")?.classList.contains("app--plain")).toBe(true);
});

test("a second entry adds a second lazy chunk that is fetched only when its route shows, with no other file edited", async () => {
  render(<AppRoutes routes={two} />);
  await screen.findByRole("heading", { name: "First screen" });
  expect(loadSecond).not.toHaveBeenCalled();
  await goTo("/second");
  expect(await screen.findByRole("heading", { name: "Second screen" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "First screen" })).toBeNull();
  expect(loadSecond).toHaveBeenCalledTimes(1);
});

test("a deep link opens its route, Back returns, and an unknown path shows the first route", async () => {
  window.history.replaceState(null, "", "/second/");
  render(<AppRoutes routes={two} />);
  expect(await screen.findByRole("heading", { name: "Second screen" })).toBeTruthy();
  await goTo("/nowhere");
  expect(await screen.findByRole("heading", { name: "First screen" })).toBeTruthy();
});

test("a screen's overlay is drawn on its own route only; the map itself stays", async () => {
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

test("a screen outside AppRoutes that sets an overlay fails visibly", () => {
  allowConsoleError("Error: useMapOverlay needs AppRoutes");
  render(
    <ErrorBoundary>
      <First />
    </ErrorBoundary>,
  );
  expect(screen.getByRole("alert").textContent).toContain("Something went wrong");
});

test("a route whose loader rejects shows the failure with focus on its container", async () => {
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

test("a screen's own render error reaches the root error boundary exactly once", async () => {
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
  // Every import the render started (the screen and the shell's lazy parts) settles inside act.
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

test("a hidden screen's setter, called while another route shows, never draws on the shown route's map", async () => {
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

// The section nav.

/** The section nav is built from the route table and drawn only from two routes. */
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

// The nav's links are links with `aria-current="page"`, never tabs.
test("four routes draw a four-link section nav between the header and main, the current one marked", async () => {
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

test("a tab opens its route in the page and moves aria-current to it", async () => {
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

test("opening a tab from a peeking sheet opens it to half", async () => {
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

// The first visit to a route whose chunk is not loaded announces once: not both the pending status and the route
// status.
test("a navigation to an unloaded route announces once: the route status, not the pending text", async () => {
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

test("one route draws no section nav and the sheet takes the plain geometry", async () => {
  const { container } = render(<AppRoutes routes={[four[0]]} />);
  await screen.findByRole("heading", { name: "Nearby screen" });
  expect(screen.queryByRole("navigation")).toBeNull();
  expect(container.querySelector(".app")?.classList.contains("app--plain")).toBe(true);
});

// `nav` is optional: a route without it (Station detail) is no tab.
test("a route without nav is no tab, and two routes with only one tab draw no nav", async () => {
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
