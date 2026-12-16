import { stationId } from "@metro/core";
import { expect, test } from "vitest";

import { fareHref, stationHref } from "./href";

const farmgate = stationId("farmgate");
const motijheel = stationId("motijheel");

test("planning#305 a station links to its own page", () => {
  expect(stationHref(farmgate)).toBe("/station/farmgate");
});

test("planning#306 two different ends link to the pair's page; one end keeps the query form", () => {
  expect(fareHref({ from: farmgate, to: motijheel })).toBe("/fare/farmgate/motijheel");
  expect(fareHref({ from: farmgate })).toBe("/fare?from=farmgate");
  expect(fareHref({ to: motijheel })).toBe("/fare?to=motijheel");
});

test("planning#304 the same station at both ends keeps the query form: no /fare/a/a page is built", () => {
  expect(fareHref({ from: farmgate, to: farmgate })).toBe("/fare?from=farmgate&to=farmgate");
});
