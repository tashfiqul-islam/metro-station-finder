import { describe, expect, test } from "vitest";

import { baselineDataset } from "../stations/dataset.ts";
import { stationId } from "../stations/station.ts";
import { concessionFare } from "./discounts.ts";
import { findFare } from "./quote-fare.ts";

/**
 * Fixture: the DMTCL concession fare table for senior citizens (65 or over) and passengers with disabilities, signed
 * 25.05.2026 by three DMTCL officers (evidence S5, Primary). Transcribed by eye, cell by cell, from the scanned PDF
 * rendered at 4x (planning#363); Bangla digits written as Arabic numerals. Rows are From, columns To, both in the
 * table's order 1 to 16 (Uttara North to Motijheel); the table's row and column 17, Kamalapur, is not open and is
 * left out. The table is independent of `concessionFare`: a mismatch is a misread or a rule error, never a reason to
 * change this fixture without the source.
 */
const tableOrder = [
  "uttara-north",
  "uttara-center",
  "uttara-south",
  "pallabi",
  "mirpur-11",
  "mirpur-10",
  "kazipara",
  "shewrapara",
  "agargaon",
  "bijoy-sharani",
  "farmgate",
  "karwan-bazar",
  "shahbagh",
  "dhaka-university",
  "bangladesh-secretariat",
  "motijheel",
] as const;

const dmtclConcessionTable: readonly (readonly number[])[] = [
  [0, 15, 15, 20, 20, 30, 30, 35, 45, 45, 50, 60, 60, 65, 65, 75],
  [15, 0, 15, 15, 20, 20, 30, 30, 35, 45, 45, 50, 60, 60, 65, 65],
  [15, 15, 0, 15, 15, 20, 20, 30, 30, 35, 45, 45, 50, 50, 60, 65],
  [20, 15, 15, 0, 15, 15, 15, 20, 20, 30, 35, 35, 45, 45, 50, 60],
  [20, 20, 15, 15, 0, 15, 15, 15, 20, 30, 30, 35, 35, 45, 50, 50],
  [30, 20, 20, 15, 15, 0, 15, 15, 15, 20, 20, 30, 35, 35, 45, 45],
  [30, 30, 20, 15, 15, 15, 0, 15, 15, 15, 20, 30, 30, 35, 35, 45],
  [35, 30, 30, 20, 15, 15, 15, 0, 15, 15, 15, 20, 30, 30, 35, 35],
  [45, 35, 30, 20, 20, 15, 15, 15, 0, 15, 15, 15, 20, 20, 30, 35],
  [45, 45, 35, 30, 30, 20, 15, 15, 15, 0, 15, 15, 15, 20, 30, 30],
  [50, 45, 45, 35, 30, 20, 20, 15, 15, 15, 0, 15, 15, 15, 20, 20],
  [60, 50, 45, 35, 35, 30, 30, 20, 15, 15, 15, 0, 15, 15, 15, 20],
  [60, 60, 50, 45, 35, 35, 30, 30, 20, 15, 15, 15, 0, 15, 15, 15],
  [65, 60, 50, 45, 45, 35, 35, 30, 20, 20, 15, 15, 15, 0, 15, 15],
  [65, 65, 60, 50, 50, 45, 35, 35, 30, 30, 20, 15, 15, 15, 0, 15],
  [75, 65, 65, 60, 50, 45, 45, 35, 35, 30, 20, 20, 15, 15, 15, 0],
];

const { stations, fares } = baselineDataset;

const cells = tableOrder.flatMap((from, row) =>
  tableOrder.map((to, column) => ({
    label: `${from} to ${to}`,
    from,
    to,
    official: dmtclConcessionTable[row]?.[column],
  })),
);

describe("concessionFare against the DMTCL concession table, cell by cell (planning#363)", () => {
  test("the fixture is 16 x 16 in the dataset's station order", () => {
    expect(stations.map(({ id }) => id)).toEqual(tableOrder);
    expect(dmtclConcessionTable.map((row) => row.length)).toEqual(tableOrder.map(() => 16));
    expect(cells).toHaveLength(256);
  });

  test.each(cells)("$label: $official taka", ({ from, to, official }) => {
    const quote = findFare(fares, stationId(from), stationId(to));
    if (quote.kind !== "fare") throw new Error(`No fare for ${from} to ${to}`);
    expect(concessionFare(quote.fare).amount).toBe(official);
  });
});
