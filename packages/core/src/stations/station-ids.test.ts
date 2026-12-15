import { describe, expect, test } from "vitest";

import { baselineDataset } from "./dataset.ts";
import { isKnownStationId, stationIds } from "./station-ids.ts";
import { isStationId } from "./station.ts";

describe("stationIds", () => {
  test("lists exactly the dataset's station ids, in dataset order", () => {
    expect([...stationIds]).toEqual(baselineDataset.stations.map((station) => station.id));
  });

  test("isKnownStationId accepts only listed ids", () => {
    for (const id of stationIds) expect(isKnownStationId(id)).toBe(true);
    for (const other of ["gulshan-avenue-road", "23-8712-90-3671", "Pallabi", "", 11, null]) {
      expect(isKnownStationId(other)).toBe(false);
    }
    // A slug-shaped id that is not on the line is still refused.
    expect(isStationId("gulshan-avenue-road")).toBe(true);
  });
});
