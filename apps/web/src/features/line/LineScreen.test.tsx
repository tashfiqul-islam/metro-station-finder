import { stationId } from "@metro/core";
import type { Station } from "@metro/core";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { setRoutePaths } from "../../navigation";
import LineScreen from "./LineScreen";

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
beforeEach(() => {
  setRoutePaths(["/", "/line", "/station"]);
  window.history.replaceState(null, "", "/line");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setRoutePaths([]);
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

/** A synthetic five-station line: made-up names and a placeholder coordinate, never a real place. */
const NAMES = ["Alder Gate", "Birch Row", "Cedar Cross", "Damson Hill", "Elm Quay"];
const line: Station[] = NAMES.map((name) => ({
  id: stationId(name.toLowerCase().replace(" ", "-")),
  name,
  coordinate: { lat: 0, lng: 0 },
  aliases: [],
}));

const show = () => render(<LineScreen params={{}} stations={line} />);
const list = (): HTMLElement => screen.getByRole("list");
const rows = (): HTMLAnchorElement[] => within(list()).getAllByRole("link");
const radio = (name: string): HTMLInputElement =>
  within(screen.getByRole("group", { name: "Direction" })).getByRole("radio", { name });

/**
 * Storage the screen could write to, reached through the `localStorage` getter (a spy on `Storage.prototype`
 * does not reach happy-dom's store).
 */
function watchStorage() {
  const setItem = vi.fn<Storage["setItem"]>();
  const store: Storage = {
    length: 0,
    key: () => null,
    clear: () => {},
    getItem: () => null,
    setItem,
    removeItem: () => {},
  };
  vi.spyOn(window, "localStorage", "get").mockReturnValue(store);
  vi.spyOn(window, "sessionStorage", "get").mockReturnValue(store);
  return setItem;
}

test("planning#192 AC1 the head reads the count and the ends from the dataset; rows run from the first station, ends tagged Terminus", () => {
  show();
  const heading = screen.getByRole("heading", { level: 1 });
  expect(heading.textContent).toBe("Line 6");
  expect(screen.getByRole("region", { name: "Line 6" })).toBeTruthy();
  expect(document.querySelector(".eyebrow")?.textContent).toBe("MRT · Dhaka Metro Rail");
  expect(document.querySelector(".metric__unit")?.textContent).toBe("5 stations");
  expect(document.querySelector(".metric__label")?.textContent).toBe("Alder Gate to Elm Quay");
  const ends = document.querySelector(".line-head__ends");
  expect(ends?.getAttribute("aria-hidden")).toBe("true");
  expect([...(ends?.children ?? [])].map((end) => end.textContent)).toEqual([
    "Alder Gate",
    "Elm Quay",
  ]);
  expect(document.querySelector(".line-head__bar")?.getAttribute("aria-hidden")).toBe("true");

  expect(list().tagName).toBe("OL");
  expect(list().getAttribute("aria-label")).toBe("Line 6 stations, towards Elm Quay");
  expect(list().dataset["dir"]).toBe("south");
  expect(within(list()).getAllByRole("listitem")).toHaveLength(5);
  expect(rows().map((row) => row.querySelector(".line-row__name")?.textContent)).toEqual([
    "Alder GateTerminus",
    "Birch Row",
    "Cedar Cross",
    "Damson Hill",
    "Elm QuayTerminus",
  ]);
  expect(rows().map((row) => row.classList.contains("line-row--term"))).toEqual([
    true,
    false,
    false,
    false,
    true,
  ]);
  expect(rows()[0]?.querySelector(".line-row__sub")?.textContent).toBe("Stop 1 of 5");
  // The stop number is for the eye; the row's name says it in words.
  const index = rows()[0]?.querySelector(".line-row__idx");
  expect(index?.textContent).toBe("01");
  expect(index?.getAttribute("aria-hidden")).toBe("true");
  expect(rows()[1]?.getAttribute("href")).toBe("/station?station=birch-row");
  // Decision 2: no service badge.
  expect(document.body.textContent).not.toContain("In service");
  expect(document.querySelector(".service")).toBeNull();
});

test("planning#192 AC2 Towards the first station reverses the rows, each keeping its stop, and writes nothing to storage", () => {
  const setItem = watchStorage();
  show();
  expect(radio("Towards Elm Quay").checked).toBe(true);
  expect(radio("Towards Alder Gate").checked).toBe(false);
  fireEvent.click(radio("Towards Alder Gate"));
  expect(radio("Towards Alder Gate").checked).toBe(true);
  expect(list().getAttribute("aria-label")).toBe("Line 6 stations, towards Alder Gate");
  expect(list().dataset["dir"]).toBe("north");
  expect(rows().map((row) => row.querySelector(".line-row__sub")?.textContent)).toEqual([
    "Stop 5 of 5",
    "Stop 4 of 5",
    "Stop 3 of 5",
    "Stop 2 of 5",
    "Stop 1 of 5",
  ]);
  expect(rows()[0]?.getAttribute("href")).toBe("/station?station=elm-quay");
  expect(rows()[0]?.querySelector(".line-row__idx")?.textContent).toBe("05");
  // The head does not turn with the list.
  expect(document.querySelector(".metric__label")?.textContent).toBe("Alder Gate to Elm Quay");
  fireEvent.click(radio("Towards Elm Quay"));
  expect(rows()[0]?.getAttribute("href")).toBe("/station?station=alder-gate");
  expect(setItem).not.toHaveBeenCalled();
});

test("planning#192 AC3 a row navigates in the page to its Station detail, with only the station id in the URL", () => {
  show();
  const before = window.history.length;
  act(() => {
    rows()[2]?.click();
  });
  expect(window.location.pathname + window.location.search).toBe("/station?station=cedar-cross");
  expect(window.history.length).toBe(before + 1);
});

test("planning#192 a line with no stations fails visibly instead of drawing an empty head", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(() => render(<LineScreen params={{}} stations={[]} />)).toThrow(
    "The line has no stations",
  );
});

test("planning#192 the bundled dataset is the default line", () => {
  render(<LineScreen params={{}} />);
  expect(rows().length).toBeGreaterThan(1);
  expect(document.querySelector(".metric__unit")?.textContent).toBe(`${rows().length} stations`);
});
