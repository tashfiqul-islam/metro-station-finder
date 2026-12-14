import { stationId } from "@metro/core";
import type { FareTable } from "@metro/core";
import { expect, test } from "vitest";

import { bandOf, cellBand, fareCell, fareRange } from "./fare-bands";

const a = stationId("stop-a");
const b = stationId("stop-b");
const c = stationId("stop-c");
const d = stationId("stop-d");

/** A synthetic table: c to d is a gap (`-1`), d to c a zero. */
const table: FareTable = {
  order: [a, b, c, d],
  amounts: [
    [0, 15, 25, 35],
    [15, 0, 15, 25],
    [25, 15, 0, -1],
    [35, 25, 0, 0],
  ],
};

test("planning#191 a cell is the same station, a fare, or no fare for a gap or a zero", () => {
  expect(fareCell(table, a, a)).toEqual({ kind: "same" });
  expect(fareCell(table, a, c)).toEqual({ kind: "fare", amount: 25 });
  expect(fareCell(table, c, d)).toEqual({ kind: "none" });
  expect(fareCell(table, d, c)).toEqual({ kind: "none" });
  // A station the table lacks is no fare too, never a zero.
  expect(fareCell(table, a, stationId("stop-z"))).toEqual({ kind: "none" });
});

test("planning#191 the range is read from the fares, not typed; no fare at all has none", () => {
  const cells = [a, b, c, d].flatMap((row) =>
    [a, b, c, d].map((column) => fareCell(table, row, column)),
  );
  expect(fareRange(cells)).toEqual({ low: 15, high: 35 });
  expect(fareRange([{ kind: "same" }, { kind: "none" }])).toBeNull();
});

test("planning#191 bands spread evenly from the lowest fare (1) to the highest (9); one fare alone is band 1", () => {
  const range = { low: 20, high: 100 };
  // The real table's 20 to 100 taka in steps of 10: one band each.
  expect([20, 30, 40, 50, 60, 70, 80, 90, 100].map((amount) => bandOf(amount, range))).toEqual([
    1, 2, 3, 4, 5, 6, 7, 8, 9,
  ]);
  expect(bandOf(40, { low: 40, high: 40 })).toBe(1);
});

test("planning#191 AC5 the same station is band 0; a gap has no band, never a zero", () => {
  const range = { low: 15, high: 35 };
  expect(cellBand({ kind: "same" }, range)).toBe("0");
  expect(cellBand({ kind: "fare", amount: 35 }, range)).toBe("9");
  expect(cellBand({ kind: "none" }, range)).toBeUndefined();
  expect(cellBand({ kind: "fare", amount: 35 }, null)).toBeUndefined();
});
