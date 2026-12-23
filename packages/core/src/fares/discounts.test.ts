import { describe, expect, test } from "vitest";

import { baselineDataset } from "../stations/dataset.ts";
import { cardFare, concessionFare } from "./discounts.ts";
import { createFare } from "./fare.ts";
import { findFare } from "./quote-fare.ts";

const { stations, fares } = baselineDataset;

const pairs = stations.flatMap((from) =>
  stations.map((to) => {
    const quote = findFare(fares, from.id, to.id);
    if (quote.kind !== "fare") throw new Error(`No fare for ${from.id} to ${to.id}`);
    return { label: `${from.id} to ${to.id}`, fare: quote.fare };
  }),
);

// The concession fare of every pair is checked cell by cell against the DMTCL table in concession-table.test.ts.
describe("the card fare over every pair of the baseline matrix", () => {
  test("covers all 256 pairs", () => {
    expect(pairs).toHaveLength(256);
  });

  test.each(pairs)("$label: the card fare is exactly 90% of the fare", ({ fare }) => {
    expect(cardFare(fare)).toEqual(createFare((fare.amount / 10) * 9));
  });
});

describe("cardFare", () => {
  test("rejects a fare that would not give a whole taka", () => {
    expect(() => cardFare(createFare(25))).toThrow(RangeError);
  });
});

describe("concessionFare rounding (DMTCL table note 2)", () => {
  test.each([
    [30, 20], // 22.5, exact half, rounds down
    [50, 35], // 37.5
    [70, 50], // 52.5
    [90, 65], // 67.5
    [28, 20], // 21, below half, rounds down
    [32, 25], // 24, above half, rounds up
    [0, 0],
  ])("%i taka gives %i taka", (amount, expected) => {
    expect(concessionFare(createFare(amount))).toEqual(createFare(expected));
  });
});
