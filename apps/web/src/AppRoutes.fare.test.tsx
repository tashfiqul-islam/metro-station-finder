import { act, cleanup, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { settleImports } from "../test-support/lazy";
import { AppRoutes } from "./AppRoutes";

/**
 * planning#190: Route and fare in the app's own route table, wired by `AppRoutes`: its query (ADR-0028), its title
 * and focus on arrival, and its trip on the shell's one map, drawn on this route only (ADR-0030).
 */
const COLD_GRAPH_MS = 30_000;
beforeAll(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  await Promise.all([
    import("./features/fare/FareScreen"),
    import("./features/nearby/Nearby"),
    import("./shell/map/MapLayer"),
  ]);
}, COLD_GRAPH_MS);
beforeEach(() => {
  window.history.replaceState(null, "", "/");
});
afterEach(async () => {
  await settleImports();
  cleanup();
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

const fareHeading = () => screen.findByRole("heading", { level: 1, name: "Route and fare" });
const mapDesc = (): string => document.querySelector(".line-map svg desc")?.textContent ?? "";
const goTo = async (path: string): Promise<void> => {
  await act(async () => {
    window.history.pushState(null, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
};

test("planning#190 AC1 an arrival at /fare titles the page Route and fare and focuses its h1", async () => {
  render(<AppRoutes />);
  await screen.findByRole("heading", { level: 1, name: "Nearest Metro station" });
  await goTo("/fare?from=mirpur-11&to=shahbagh");
  const heading = await fareHeading();
  expect(document.title).toBe("Route and fare");
  expect(document.activeElement).toBe(heading);
  expect(screen.getByRole("button", { name: "From: Mirpur 11" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "To: Shahbag" })).toBeTruthy();
});

test.each([
  ["an unknown station", "/fare?from=not-a-station"],
  ["a repeated parameter", "/fare?from=pallabi&from=farmgate"],
  ["a position-like value", "/fare?from=23.8,90.4"],
  ["a parameter the route does not take", "/fare?place=farmgate"],
])("planning#190 AC2 %s is dropped from the URL and the screen is empty", async (_name, path) => {
  window.history.replaceState(null, "", path);
  render(<AppRoutes />);
  await fareHeading();
  expect(window.location.pathname + window.location.search).toBe("/fare");
  expect(screen.getByRole("button", { name: "From: Choose station" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "To: Choose station" })).toBeTruthy();
  expect(document.querySelector(".ticket")).toBeNull();
});

test("planning#190 AC9 both ends set draw the trip on the shell map, and another route does not", async () => {
  window.history.replaceState(null, "", "/fare?from=mirpur-11&to=shahbagh");
  render(<AppRoutes />);
  await fareHeading();
  await screen.findByRole("region", { name: "Line map" });
  expect(mapDesc()).toContain("Highlighted: Mirpur 11, Shahbag.");
  expect(mapDesc()).toContain("Trip from Mirpur 11 to Shahbag.");
  await goTo("/");
  await screen.findByRole("heading", { level: 1, name: "Nearest Metro station" });
  expect(mapDesc()).not.toContain("Trip from");
  expect(mapDesc()).not.toContain("Highlighted");
  // Back on the kept screen, its trip is drawn again and its ids are back in the URL.
  await goTo("/fare");
  await fareHeading();
  expect(mapDesc()).toContain("Trip from Mirpur 11 to Shahbag.");
  expect(window.location.pathname + window.location.search).toBe("/fare/mirpur-11/shahbagh");
});

test("planning#190 a station id in the URL sets that end and leaves the other as it is", async () => {
  window.history.replaceState(null, "", "/fare?from=pallabi&to=farmgate");
  render(<AppRoutes />);
  await fareHeading();
  await goTo("/");
  await screen.findByRole("heading", { level: 1, name: "Nearest Metro station" });
  // Station detail sends `?from=` alone (planning#194).
  await goTo("/fare?from=motijheel");
  await fareHeading();
  expect(screen.getByRole("button", { name: "From: Motijheel" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "To: Farmgate" })).toBeTruthy();
  expect(window.location.pathname + window.location.search).toBe("/fare/motijheel/farmgate");
});

test("planning#311 a Back or Forward to an old query link of the pair already shown also becomes its page", async () => {
  window.history.replaceState(null, "", "/fare/mirpur-11/shahbagh");
  render(<AppRoutes />);
  await fareHeading();
  // The same pair by its old query link, as a Back or Forward to an entry made before planning#306 brings it.
  await goTo("/fare?from=mirpur-11&to=shahbagh");
  await vi.waitFor(() => {
    expect(window.location.pathname + window.location.search).toBe("/fare/mirpur-11/shahbagh");
  });
  // A link naming one end of the pair shown keeps the other end, so it too becomes the pair's page, replaced once.
  const replace = vi.spyOn(window.history, "replaceState");
  await goTo("/fare?from=mirpur-11");
  await vi.waitFor(() => {
    expect(window.location.pathname + window.location.search).toBe("/fare/mirpur-11/shahbagh");
  });
  expect(screen.getByRole("button", { name: "To: Shahbag" })).toBeTruthy();
  expect(replace).toHaveBeenCalledTimes(1);
  replace.mockRestore();
});

test("planning#303 R6 an unknown station id keeps the valid end, says which end it named, and leaves the URL", async () => {
  window.history.replaceState(null, "", "/fare?from=bogus&to=farmgate");
  render(<AppRoutes />);
  await fareHeading();
  expect(screen.getByRole("button", { name: "From: Choose station" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "To: Farmgate" })).toBeTruthy();
  expect(
    screen.getByText("The link’s From station isn’t on Line 6. Choose one instead."),
  ).toBeTruthy();
  expect(screen.queryByText(/To station isn’t on Line 6/u)).toBeNull();
  expect(window.location.search).toBe("?to=farmgate");
});

test("planning#306 a fare pair's own page, /fare/<from>/<to>, draws the pair and keeps its URL", async () => {
  window.history.replaceState(null, "", "/fare/mirpur-11/shahbagh");
  render(<AppRoutes />);
  await fareHeading();
  expect(screen.getByRole("button", { name: "From: Mirpur 11" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "To: Shahbag" })).toBeTruthy();
  expect(document.querySelector(".ticket")).not.toBeNull();
  expect(window.location.pathname + window.location.search).toBe("/fare/mirpur-11/shahbagh");
});

test.each([
  ["a position-like From", "/fare/23.8,90.4/motijheel"],
  ["a position-like To", "/fare/motijheel/23.8,90.4"],
  ["an encoded position-like From", "/fare/23%2E8%2C90%2E4/motijheel"],
  ["a pair's page with an end in the query too", "/fare/mirpur-11/shahbagh?from=pallabi"],
  ["a pair's page with a query the route does not take", "/fare/mirpur-11/shahbagh?place=x"],
])(
  "planning#306 %s is refused: the URL becomes /fare and the screen is empty",
  async (_name, path) => {
    window.history.replaceState(null, "", path);
    render(<AppRoutes />);
    await fareHeading();
    expect(window.location.pathname + window.location.search).toBe("/fare");
    expect(screen.getByRole("button", { name: "From: Choose station" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "To: Choose station" })).toBeTruthy();
    expect(document.querySelector(".ticket")).toBeNull();
  },
);

test("planning#306 an unknown station in a pair's page keeps the valid end and writes back only its id", async () => {
  window.history.replaceState(null, "", "/fare/bogus/farmgate");
  render(<AppRoutes />);
  await fareHeading();
  expect(screen.getByRole("button", { name: "To: Farmgate" })).toBeTruthy();
  expect(
    screen.getByText("The link’s From station isn’t on Line 6. Choose one instead."),
  ).toBeTruthy();
  expect(window.location.pathname + window.location.search).toBe("/fare?to=farmgate");
});
