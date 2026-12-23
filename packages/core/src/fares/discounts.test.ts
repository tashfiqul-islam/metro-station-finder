import { describe, expect, test } from "vitest";

import { baselineDataset } from "../stations/dataset.ts";
import { cardFare, concessionFare } from "./discounts.ts";
import { createFare } from "./fare.ts";
import { findFare } from "./quote-fare.ts";

const { stations, fares } = baselineDataset;

/**
 * Concession price per standard fare, read from the DMTCL concession table signed 25.05.2026 (evidence S5),
 * e.g. Uttara North to Uttara Center 20 to 15, to Pallabi 30 to 20, to Shewrapara 50 to 35, to Farmgate 70 to 50,
 * to Dhaka University 90 to 65, to Motijheel 100 to 75.
 */
const officialConcession: Readonly<Record<number, number>> = {
  0: 0,
  20: 15,
  30: 20,
  40: 30,
  50: 35,
  60: 45,
  70: 50,
  80: 60,
  90: 65,
  100: 75,
};

const pairs = stations.flatMap((from) =>
  stations.map((to) => {
    const quote = findFare(fares, from.id, to.id);
    if (quote.kind !== "fare") throw new Error(`No fare for ${from.id} to ${to.id}`);
    return { label: `${from.id} to ${to.id}`, fare: quote.fare };
  }),
);

describe("discounted fares over every pair of the baseline matrix", () => {
  test("covers all 256 pairs", () => {
    expect(pairs).toHaveLength(256);
  });

  test.each(pairs)("$label: the card fare is exactly 90% of the fare", ({ fare }) => {
    expect(cardFare(fare)).toEqual(createFare((fare.amount / 10) * 9));
  });

  test.each(pairs)("$label: the concession fare matches the DMTCL table", ({ fare }) => {
    expect(concessionFare(fare)).toEqual(createFare(officialConcession[fare.amount] ?? Number.NaN));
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
