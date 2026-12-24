import { stationId } from "@metro/core";
import type { Station, StationDataset, StationId } from "@metro/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { stubMatchMedia } from "../../../test-support/match-media";
import { settleShell } from "../../../test-support/shell";
import { setRoutePaths } from "../../navigation";
import { AppShell } from "../../shell/AppShell";
import { MapOverlayContext } from "../../shell/map/overlay-context";
import { fareCopy } from "./copy";
import FareScreen from "./FareScreen";

const COLD_GRAPH_MS = 30_000;
beforeAll(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  // The toast view is a lazy shell part: loaded here so a test waits only for what it checks.
  await import("../../shell/toast-view");
  await settleShell();
}, COLD_GRAPH_MS);
beforeEach(() => {
  setRoutePaths(["/", "/fare"]);
  window.history.replaceState(null, "", "/fare");
  stubMatchMedia(() => false);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setRoutePaths([]);
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

/**
 * A synthetic line of 6 made-up stops (placeholder coordinate, never a real place): a fare of 10 per stop plus 10,
 * except a gap (`-1`) from stop 2 to stop 4.
 */
const COUNT = 6;
const stations: Station[] = Array.from({ length: COUNT }, (_, index) => ({
  id: stationId(`stop-${index + 1}`),
  name: `Station ${index + 1}`,
  coordinate: { lat: 0, lng: 0 },
  aliases: [],
  maps: { name: "Synthetic", placeId: "synthetic" },
}));
const dataset: StationDataset = {
  version: "synthetic",
  source: "test",
  stations,
  fares: {
    order: stations.map(({ id }) => id),
    amounts: stations.map((_, row) =>
      stations.map((__, column) => {
        if (row === 1 && column === 3) return -1;
        return row === column ? 0 : 10 + 10 * Math.abs(row - column);
      }),
    ),
  },
};
const stop = (n: number): StationId => stationId(`stop-${n}`);

function show(params: { readonly from?: StationId; readonly to?: StationId } = {}): HTMLElement {
  render(
    <AppShell>
      <MapOverlayContext value={vi.fn<() => void>()}>
        <FareScreen params={params} dataset={dataset} />
      </MapOverlayContext>
    </AppShell>,
  );
  return screen.getByRole("application", { name: fareCopy.fareMapLabel });
}

const live = (): Element | null => document.querySelector('.fare-map [aria-live="polite"]');
const reading = (): string => live()?.querySelector(".fare-map__read")?.textContent ?? "";
const value = (): string => live()?.querySelector(".fare-map__value")?.textContent ?? "";
/** The spoken card fare line of the reading (planning#363), or null when the reading has none. */
const card = (): string | null =>
  live()?.querySelector(".fare-card:not([aria-hidden])")?.textContent ?? null;
/**
 * planning#364: the reading always holds exactly one card line, so the head keeps its height; a reading with no card
 * fare holds a placeholder hidden from screen readers. True when that one line is the placeholder.
 */
const cardPlaceholder = (): boolean => {
  const lines = live()?.querySelectorAll(".fare-card") ?? [];
  expect(lines).toHaveLength(1);
  return lines[0]?.getAttribute("aria-hidden") === "true";
};
const cells = (): Element[] => [...document.querySelectorAll(".fare-map__cell")];
const cell = (row: number, column: number): Element => {
  const found = cells()[(row - 1) * COUNT + (column - 1)];
  if (found === undefined) throw new Error("no such cell");
  return found;
};
const toastText = (): string => document.querySelector(".toast")?.textContent ?? "";

test("planning#191 the grid is one tab stop named for its keys, with a cell for every trip, the trip selected", () => {
  const grid = show({ from: stop(2), to: stop(5) });
  expect(grid.tabIndex).toBe(0);
  expect(grid.getAttribute("aria-roledescription")).toBe(fareCopy.fareTable);
  expect(cells()).toHaveLength(COUNT * COUNT);
  expect(grid.querySelectorAll("[tabindex]")).toHaveLength(0);
  expect(cell(2, 5).hasAttribute("data-selected")).toBe(true);
  expect(document.querySelectorAll(".fare-map__cell[data-selected]")).toHaveLength(1);
  expect(reading()).toBe("Station 2 to Station 5");
  expect(value()).toBe("৳40 40 taka");
  expect(card()).toBe("With MRT or Rapid Pass ৳36 36 taka");
  expect(cardPlaceholder()).toBe(false);
  expect(screen.getByRole("region", { name: fareCopy.fareMap })).toBeTruthy();
  // Focus brings the whole grid into view, nearest edge first.
  const scroll = vi.spyOn(grid, "scrollIntoView");
  grid.focus();
  expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
});

test("planning#191 AC5 arrows move the active cell and the polite reading follows; the edges hold", () => {
  const grid = show({ from: stop(2), to: stop(5) });
  fireEvent.keyDown(grid, { key: "ArrowRight" });
  expect([reading(), value()]).toEqual(["Station 2 to Station 6", "৳50 50 taka"]);
  // planning#363: the card fare follows the active cell, 10% off.
  expect(card()).toBe("With MRT or Rapid Pass ৳45 45 taka");
  expect(cardPlaceholder()).toBe(false);
  expect(cell(2, 6).hasAttribute("data-active")).toBe(true);
  fireEvent.keyDown(grid, { key: "ArrowRight" });
  expect(reading()).toBe("Station 2 to Station 6");
  fireEvent.keyDown(grid, { key: "ArrowDown" });
  expect(reading()).toBe("Station 3 to Station 6");
  fireEvent.keyDown(grid, { key: "ArrowUp" });
  fireEvent.keyDown(grid, { key: "ArrowUp" });
  fireEvent.keyDown(grid, { key: "ArrowUp" });
  expect(reading()).toBe("Station 1 to Station 6");
  fireEvent.keyDown(grid, { key: "ArrowLeft" });
  expect(reading()).toBe("Station 1 to Station 5");
  // Another key is not the grid's.
  fireEvent.keyDown(grid, { key: "a" });
  expect(reading()).toBe("Station 1 to Station 5");
  // The trip itself is unchanged until Enter.
  expect(screen.getByRole("button", { name: "From: Station 2" })).toBeTruthy();
});

test("planning#191 AC5 Enter sets the trip, moves the handles and shows the toast; Undo restores both ends", async () => {
  const grid = show({ from: stop(2), to: stop(5) });
  fireEvent.keyDown(grid, { key: "ArrowDown" });
  fireEvent.keyDown(grid, { key: "ArrowRight" });
  await act(async () => {
    fireEvent.keyDown(grid, { key: "Enter" });
  });
  expect(screen.getByRole("button", { name: "From: Station 3" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "To: Station 6" })).toBeTruthy();
  expect(screen.getByRole("slider", { name: "From" }).getAttribute("aria-valuenow")).toBe("3");
  expect(screen.getByRole("slider", { name: "To" }).getAttribute("aria-valuenow")).toBe("6");
  expect(cell(3, 6).hasAttribute("data-selected")).toBe(true);
  expect(toastText()).toContain(fareCopy.destinationSet("Station 6"));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  });
  expect(screen.getByRole("button", { name: "From: Station 2" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "To: Station 5" })).toBeTruthy();
});

test("planning#191 a choice that changes only From names From in the toast", async () => {
  const grid = show({ from: stop(2), to: stop(5) });
  fireEvent.keyDown(grid, { key: "ArrowUp" });
  await act(async () => {
    fireEvent.keyDown(grid, { key: "Enter" });
  });
  expect(screen.getByRole("button", { name: "From: Station 1" })).toBeTruthy();
  expect(toastText()).toContain(fareCopy.originSet("Station 1"));
});

test("planning#191 AC5 the diagonal is the same station with no fare; a gap reads no fare and has no band", () => {
  const grid = show({ from: stop(2), to: stop(5) });
  for (let step = 0; step < 3; step += 1) fireEvent.keyDown(grid, { key: "ArrowLeft" });
  expect([reading(), value()]).toEqual(["Station 2 to Station 2", fareCopy.sameStation]);
  expect(card()).toBeNull();
  expect(cardPlaceholder()).toBe(true);
  expect(cell(2, 2).getAttribute("data-band")).toBe("0");
  fireEvent.keyDown(grid, { key: "ArrowRight" });
  fireEvent.keyDown(grid, { key: "ArrowRight" });
  expect([reading(), value()]).toEqual(["Station 2 to Station 4", fareCopy.noFareShort]);
  expect(card()).toBeNull();
  expect(cardPlaceholder()).toBe(true);
  expect(cell(2, 4).hasAttribute("data-band")).toBe(false);
  expect(live()?.querySelector(".fare-map__value")?.hasAttribute("data-none")).toBe(true);
  // A fare's band is never 0: the lowest fare is band 1, the highest band 9.
  expect(cell(1, 2).getAttribute("data-band")).toBe("1");
  expect(cell(1, 6).getAttribute("data-band")).toBe("9");
});

test("planning#191 the legend shows the lowest and the highest fare of the table", () => {
  show();
  const scale = document.querySelector(".fare-map__legend");
  expect(scale?.textContent).toContain(fareCopy.legend);
  expect(scale?.textContent).toContain("৳20 20 taka");
  expect(scale?.textContent).toContain("৳60 60 taka");
});

test("planning#191, planning#348 m6 with no trip the reading is neutral; the pointer reads a cell on hover and sets it on click", async () => {
  const grid = show();
  expect(reading()).toBe(fareCopy.fareMapPrompt);
  expect(document.querySelector(".fare-map__value")).toBeNull();
  expect(card()).toBeNull();
  expect(cardPlaceholder()).toBe(true);
  expect(document.querySelector(".fare-map__cell[data-active]")).toBeNull();
  // Enter with no cell reached sets nothing.
  await act(async () => {
    fireEvent.keyDown(grid, { key: "Enter" });
  });
  expect(screen.getByRole("button", { name: "From: Choose station" })).toBeTruthy();
  fireEvent.pointerMove(cell(4, 1), { pointerId: 1 });
  expect(reading()).toBe("Station 4 to Station 1");
  expect(card()).toBe("With MRT or Rapid Pass ৳36 36 taka");
  expect(cardPlaceholder()).toBe(false);
  // The grid's own gaps are no cell.
  fireEvent.pointerMove(grid, { pointerId: 1 });
  fireEvent.click(grid);
  expect(reading()).toBe("Station 4 to Station 1");
  await act(async () => {
    fireEvent.click(cell(4, 1));
  });
  expect(screen.getByRole("button", { name: "From: Station 4" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "To: Station 1" })).toBeTruthy();
});

test("planning#191 the fare map steps aside while a picker is open", () => {
  show();
  fireEvent.click(screen.getByRole("button", { name: "From: Choose station" }));
  expect(screen.queryByRole("application", { name: fareCopy.fareMapLabel })).toBeNull();
});

test("planning#191 Enter on the same station or on the trip already set does nothing", async () => {
  const grid = show({ from: stop(2), to: stop(5) });
  await act(async () => {
    fireEvent.keyDown(grid, { key: "Enter" });
  });
  expect(toastText()).toBe("");
  for (let step = 0; step < 3; step += 1) fireEvent.keyDown(grid, { key: "ArrowLeft" });
  expect(reading()).toBe("Station 2 to Station 2");
  await act(async () => {
    fireEvent.keyDown(grid, { key: "Enter" });
    fireEvent.click(cell(2, 2));
  });
  expect(toastText()).toBe("");
  expect(screen.getByRole("button", { name: "To: Station 5" })).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});
