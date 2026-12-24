import type { StationId } from "@metro/core";
import { act, fireEvent, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import {
  renderFareScreen,
  setUpFareScreen,
  stop,
  syntheticDataset,
} from "../../../test-support/fare-screen";
import { fareCopy } from "./copy";

setUpFareScreen();

const COUNT = 6;
const dataset = syntheticDataset(COUNT, { from: 2, to: 4 });

function show(params: { readonly from?: StationId; readonly to?: StationId } = {}): HTMLElement {
  renderFareScreen(dataset, params);
  return screen.getByRole("application", { name: fareCopy.fareMapLabel });
}

const live = (): Element | null => document.querySelector('.fare-map [aria-live="polite"]');
const reading = (): string => live()?.querySelector(".fare-map__read")?.textContent ?? "";
const value = (): string => live()?.querySelector(".fare-map__value")?.textContent ?? "";
/** The spoken card fare line of the reading, or null when the reading has none. */
const card = (): string | null =>
  live()?.querySelector(".fare-card:not([aria-hidden])")?.textContent ?? null;
/**
 * The reading always holds one card line, so the head keeps its height. True when that line is the placeholder a
 * reading with no card fare holds, hidden from screen readers.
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

test("the grid is one tab stop named for its keys, with a cell for every trip, the trip selected", () => {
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

test("arrows move the active cell and the polite reading follows; the edges hold", () => {
  const grid = show({ from: stop(2), to: stop(5) });
  fireEvent.keyDown(grid, { key: "ArrowRight" });
  expect([reading(), value()]).toEqual(["Station 2 to Station 6", "৳50 50 taka"]);
  // The card fare follows the active cell, 10% off.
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

test("Enter sets the trip, moves the handles and shows the toast; Undo restores both ends", async () => {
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

test("a choice that changes only From names From in the toast", async () => {
  const grid = show({ from: stop(2), to: stop(5) });
  fireEvent.keyDown(grid, { key: "ArrowUp" });
  await act(async () => {
    fireEvent.keyDown(grid, { key: "Enter" });
  });
  expect(screen.getByRole("button", { name: "From: Station 1" })).toBeTruthy();
  expect(toastText()).toContain(fareCopy.originSet("Station 1"));
});

test("the diagonal is the same station with no fare; a gap reads no fare and has no band", () => {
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

test("the legend shows the lowest and the highest fare of the table", () => {
  show();
  const scale = document.querySelector(".fare-map__legend");
  expect(scale?.textContent).toContain(fareCopy.legend);
  expect(scale?.textContent).toContain("৳20 20 taka");
  expect(scale?.textContent).toContain("৳60 60 taka");
});

test("a table with no fare at all has no scale in its legend", () => {
  const { order } = dataset.fares;
  renderFareScreen({
    ...dataset,
    fares: { order, amounts: order.map(() => order.map(() => -1)) },
  });
  expect(document.querySelector(".fare-map__legend")?.textContent).toBe(fareCopy.legend);
});

test("with no trip the reading is neutral; the pointer reads a cell on hover and sets it on click", async () => {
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

test("the fare map steps aside while a picker is open", () => {
  show();
  fireEvent.click(screen.getByRole("button", { name: "From: Choose station" }));
  expect(screen.queryByRole("application", { name: fareCopy.fareMapLabel })).toBeNull();
});

test("Enter on the same station or on the trip already set does nothing", async () => {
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
