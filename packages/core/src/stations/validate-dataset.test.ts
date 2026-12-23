import { describe, expect, test } from "vitest";

import { baselineDataset } from "./dataset.ts";
import { validateDataset, type StationDataset } from "./validate-dataset.ts";

const base = baselineDataset;

function problems(dataset: StationDataset): readonly string[] {
  const result = validateDataset(dataset);
  return result.ok ? [] : result.problems;
}

function withStations(stations: StationDataset["stations"]): StationDataset {
  return { ...base, stations };
}

function withAmounts(amounts: StationDataset["fares"]["amounts"]): StationDataset {
  return { ...base, fares: { ...base.fares, amounts } };
}

function edit(i: number, j: number, value: number): StationDataset["fares"]["amounts"] {
  return base.fares.amounts.map((row, r) =>
    r === i ? row.map((v, c) => (c === j ? value : v)) : row,
  );
}

describe("validateDataset", () => {
  test("accepts the baseline dataset", () => {
    expect(validateDataset(base)).toEqual({ ok: true });
  });

  test("rejects a duplicate station id", () => {
    const [first, second, ...rest] = base.stations;
    if (!first || !second) throw new Error("fixture");
    const result = problems(withStations([first, { ...second, id: first.id }, ...rest]));
    expect(result.some((p) => p.includes("duplicate station id"))).toBe(true);
  });

  test("rejects an alias that collides with another station's name or alias", () => {
    const [first, second, ...rest] = base.stations;
    if (!first || !second) throw new Error("fixture");
    const byName = problems(withStations([first, { ...second, aliases: [first.name] }, ...rest]));
    expect(byName.some((p) => p.includes("duplicate label"))).toBe(true);
    const byAlias = problems(
      withStations([
        { ...first, aliases: ["Shared"] },
        { ...second, aliases: ["Shared"] },
        ...rest,
      ]),
    );
    expect(byAlias.some((p) => p.includes("duplicate label"))).toBe(true);
  });

  test("planning#362 rejects labels on two stations that differ only in case, spaces, underscores or hyphens", () => {
    const [first, second, ...rest] = base.stations;
    if (!first || !second) throw new Error("fixture");
    const folded = `${first.name.toUpperCase().replaceAll(" ", "_")}-`;
    const result = problems(withStations([first, { ...second, aliases: [folded] }, ...rest]));
    expect(result).toEqual([`duplicate label: ${folded}`]);
    // Two spellings of one station that fold together are not a collision.
    expect(
      problems(withStations([{ ...first, aliases: [first.name.toLowerCase()] }, second, ...rest])),
    ).toEqual([]);
  });

  test("planning#363 rejects an alias on one station that folds equal to another station's id", () => {
    const [first, second, ...rest] = base.stations;
    if (!first || !second) throw new Error("fixture");
    // The first station keeps its id but gets labels that do not fold to it, so only the id can collide.
    const { bn: _bn, ...plain } = first;
    const renamed = { ...plain, name: "Renamed", aliases: [] };
    const alias = first.id.toUpperCase();
    expect(problems(withStations([renamed, { ...second, aliases: [alias] }, ...rest]))).toEqual([
      `duplicate label: ${alias}`,
    ]);
  });

  test("planning#359 rejects a Bangla name that is not NFC Bangla text, or is shared", () => {
    const [first, second, ...rest] = base.stations;
    if (!first || !second) throw new Error("fixture");
    const notNfc = "\u0995\u09BE\u099C\u09C0\u09AA\u09BE\u09DC\u09BE"; // precomposed U+09DC
    expect(problems(withStations([{ ...first, bn: notNfc }, second, ...rest]))).toEqual([
      `Bangla name is not NFC Bangla text: ${first.id}`,
    ]);
    expect(problems(withStations([{ ...first, bn: "Uttara" }, second, ...rest]))).toEqual([
      `Bangla name is not NFC Bangla text: ${first.id}`,
    ]);
    // A station without a Bangla name is valid.
    const { bn, ...noBangla } = first;
    if (bn === undefined) throw new Error("fixture");
    expect(problems(withStations([noBangla, second, ...rest]))).toEqual([]);
    const shared = problems(withStations([first, { ...second, bn }, ...rest]));
    expect(shared.some((p) => p.includes("duplicate label"))).toBe(true);
  });

  test("rejects a fare order that differs from the station list", () => {
    const rotated = [...base.fares.order.slice(1), ...base.fares.order.slice(0, 1)];
    const result = problems({ ...base, fares: { ...base.fares, order: rotated } });
    expect(result.some((p) => p.includes("fare order"))).toBe(true);
  });

  test("rejects ragged and non-square matrices", () => {
    const ragged = base.fares.amounts.map((row, i) => (i === 3 ? row.slice(1) : row));
    expect(problems(withAmounts(ragged)).some((p) => p.includes("square"))).toBe(true);
    expect(
      problems(withAmounts(base.fares.amounts.slice(1))).some((p) => p.includes("square")),
    ).toBe(true);
  });

  test("rejects a non-zero diagonal and non-finite or negative cells", () => {
    expect(problems(withAmounts(edit(2, 2, 20))).some((p) => p.includes("diagonal"))).toBe(true);
    expect(problems(withAmounts(edit(0, 1, Number.NaN))).some((p) => p.includes("cell"))).toBe(
      true,
    );
    expect(problems(withAmounts(edit(0, 1, -20))).some((p) => p.includes("cell"))).toBe(true);
  });
});
