import { baselineDataset } from "@metro/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";

import { StationsOnTrip } from "./StationsOnTrip";

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(cleanup);
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

const { stations } = baselineDataset;
const names = (): (string | null)[] =>
  [...document.querySelectorAll(".along__name")].map((node) => node.textContent);
const ends = (): (string | null | undefined)[] =>
  [...document.querySelectorAll(".along__item--end")].map(
    (node) => node.querySelector(".along__name")?.textContent,
  );

test("planning#190 a trip of four stations or fewer lists them all, ends marked", () => {
  render(<StationsOnTrip trip={stations.slice(0, 4)} />);
  expect(names()).toEqual(["Uttara North", "Uttara Center", "Uttara South", "Pallabi"]);
  expect(ends()).toEqual(["Uttara North", "Pallabi"]);
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.getByRole("list").tagName).toBe("OL");
});

test("planning#190 a longer trip folds to two at each end; Show N more unfolds it and focus moves to the list", () => {
  render(<StationsOnTrip trip={stations.slice(0, 7)} />);
  expect(names()).toEqual(["Uttara North", "Uttara Center", "Mirpur 10", "Kazipara"]);
  expect(ends()).toEqual(["Uttara North", "Kazipara"]);
  fireEvent.click(screen.getByRole("button", { name: "Show 3 more" }));
  expect(names()).toHaveLength(7);
  expect(ends()).toEqual(["Uttara North", "Kazipara"]);
  expect(screen.queryByRole("button")).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("list"));
});
