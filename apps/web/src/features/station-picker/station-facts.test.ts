import { baselineDataset, stationId } from "@metro/core";
import type { FareTable, Station } from "@metro/core";
import { expect, test } from "vitest";

import { directionsUrl, fareRange, stopLabel } from "./station-facts";

const { stations, fares } = baselineDataset;
const named = (name: string): Station => {
  const found = stations.find((station) => station.name === name);
  if (found === undefined) throw new Error(`no station ${name}`);
  return found;
};

test("METRO-112 the fare range runs from the cheapest to the dearest trip from the station", () => {
  expect(fareRange(fares, stations, named("Uttara North"))).toEqual({
    cheapest: 20,
    dearest: 100,
  });
  expect(fareRange(fares, stations, named("Karwan Bazar"))).toEqual({
    cheapest: 20,
    dearest: 80,
  });
  expect(fareRange(fares, stations, named("Motijheel"))).toEqual({ cheapest: 20, dearest: 100 });
});

test("METRO-112 a station with no known fare has no range, and an unknown cell is left out", () => {
  const a = stationId("a");
  const b = stationId("b");
  const c = stationId("c");
  const mk = (id: typeof a, name: string): Station => ({
    id,
    name,
    coordinate: { lat: 1, lng: 2 },
    aliases: [],
    maps: { name, placeId: `place-${id}` },
  });
  const three = [mk(a, "A"), mk(b, "B"), mk(c, "C")];
  const gaps: FareTable = {
    order: [a, b, c],
    amounts: [
      [0, 30, Number.NaN],
      [30, 0, 40],
      [Number.NaN, 40, 0],
    ],
  };
  const first = three[0];
  if (first === undefined) throw new Error("fixture");
  expect(fareRange(gaps, three, first)).toEqual({ cheapest: 30, dearest: 30 });
  expect(fareRange({ order: [], amounts: [] }, three, first)).toBeNull();
});

/** The link's query as an object; a repeated parameter would be lost, so the count is checked too. */
function query(link: string): Record<string, string> {
  const url = new URL(link);
  expect(url.origin + url.pathname).toBe("https://www.google.com/maps/dir/");
  const params = Object.fromEntries(url.searchParams);
  expect(Object.keys(params)).toHaveLength(Array.from(url.searchParams).length);
  return params;
}
const PLACE = { name: "Sample Place, Sample Road", placeId: "sample-place-id" };

test("METRO-112, planning#371 a station's link names it as Google does, with its place ID and never a coordinate", () => {
  for (const { maps } of stations) {
    const link = directionsUrl(null, maps, "walk");
    expect(query(link)).toEqual({
      api: "1",
      destination: maps.name,
      destination_place_id: maps.placeId,
      travelmode: "walking",
    });
    expect(link).not.toMatch(/\d\.\d/u);
  }
});

test("planning#371 the link has the two ends in the order given, in the chosen mode", () => {
  const { maps } = named("Motijheel");
  expect(directionsUrl(maps, PLACE, "walk")).toBe(
    "https://www.google.com/maps/dir/?api=1&origin=Motijheel+Metro+Rail+Station&origin_place_id=ChIJGUn2O8C5VTcRQr7nsm1YvAc&destination=Sample+Place%2C+Sample+Road&destination_place_id=sample-place-id&travelmode=walking",
  );
  expect(query(directionsUrl(PLACE, maps, "drive"))).toEqual({
    api: "1",
    origin: PLACE.name,
    origin_place_id: PLACE.placeId,
    destination: maps.name,
    destination_place_id: maps.placeId,
    travelmode: "driving",
  });
});

test("planning#371 a destination with no name to give (the device position) is left out, for the rider to enter", () => {
  const { maps } = named("Motijheel");
  expect(query(directionsUrl(maps, null, "drive"))).toEqual({
    api: "1",
    origin: maps.name,
    origin_place_id: maps.placeId,
    travelmode: "driving",
  });
});

test("planning#371 Bangla and reserved characters in a name survive the link, and cannot add a parameter", () => {
  const name = "ঢাকা কলেজ & Sample #1?x=1&travelmode=driving, মিরপুর রোড";
  const link = directionsUrl(named("Farmgate").maps, { name, placeId: "a&b=c" }, "walk");
  expect(query(link)).toMatchObject({
    destination: name,
    destination_place_id: "a&b=c",
    travelmode: "walking",
  });
});

test("planning#371 a very long name is cut on a whole character, so the link stays within Google's 2,048 characters", () => {
  for (const letter of ["ক", "😀"]) {
    const long = { name: letter.repeat(1000), placeId: "x".repeat(200) };
    const link = directionsUrl(named("Dhaka University").maps, long, "walk");
    expect(link.length).toBeLessThanOrEqual(2048);
    expect(query(link)["destination"]).toMatch(new RegExp(`^(?:${letter})+$`, "u"));
    expect(query(link)["destination_place_id"]).toBe(long.placeId);
  }
});

test("METRO-112 the stop label has two digits", () => {
  expect(stopLabel(5)).toBe("05");
  expect(stopLabel(12)).toBe("12");
});
