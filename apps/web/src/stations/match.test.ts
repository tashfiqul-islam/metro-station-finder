import { baselineDataset, stationId } from "@metro/core";
import type { Station } from "@metro/core";
import { expect, test } from "vitest";

import { matchStations, normalizeName, splitName } from "./match";

const stations = baselineDataset.stations;
const names = (query: string): string[] =>
  matchStations(stations, query).map((match) => match.station.name);

test("METRO-112 empty and blank text match all 16 stations without a range", () => {
  expect(matchStations(stations, "")).toHaveLength(16);
  expect(matchStations(stations, " - ")).toHaveLength(16);
  expect(matchStations(stations, "").every((match) => match.range === null)).toBe(true);
});

test("METRO-112 matching is a case-insensitive substring match in dataset order", () => {
  expect(names("MIR")).toEqual(["Mirpur 11", "Mirpur 10"]);
  expect(names("pur")).toEqual(["Mirpur 11", "Mirpur 10"]);
  expect(names("zz")).toEqual([]);
});

test("METRO-112 spaces and hyphens are ignored on both sides", () => {
  expect(names("mirpur11")).toEqual(["Mirpur 11"]);
  expect(names("Mirpur - 10")).toEqual(["Mirpur 10"]);
  expect(names("karwanbazar")).toEqual(["Karwan Bazar"]);
  expect(names("karwan-bazar")).toEqual(["Karwan Bazar"]);
  expect(normalizeName("Mirpur - 11")).toBe("mirpur11");
});

test("METRO-112 the matched part of the name maps back through the ignored characters", () => {
  const match = matchStations(stations, "wanba")[0];
  expect(match?.station.name).toBe("Karwan Bazar");
  expect(splitName("Karwan Bazar", match?.range ?? null)).toEqual(["Kar", "wan Ba", "zar"]);
  const mirpur = matchStations(stations, "mir")[0];
  expect(splitName("Mirpur 11", mirpur?.range ?? null)).toEqual(["", "Mir", "pur 11"]);
});

test("METRO-112 an alias match lists the station without wrapping any part of the name", () => {
  const found = matchStations(stations, "Shahbagh");
  expect(found.map((match) => match.station.name)).toEqual(["Shahbag"]);
  expect(found[0]?.range).toBeNull();
  expect(splitName("Shahbag", null)).toEqual(["Shahbag", "", ""]);
});

test("METRO-112 a name that matches only after the first characters keeps the right range", () => {
  const odd: Station = {
    id: stationId("x"),
    name: "A - B C",
    coordinate: { lat: 0, lng: 0 },
    aliases: [],
    maps: { name: "Synthetic", placeId: "synthetic" },
  };
  const match = matchStations([odd], "bc")[0];
  expect(splitName(odd.name, match?.range ?? null)).toEqual(["A - ", "B C", ""]);
  // A station without a Bangla name is searched by its name and aliases only.
  expect(matchStations([odd], "zz")).toEqual([]);
});

test("planning#359 a Bangla name matches, as a whole or a part, without wrapping the English name", () => {
  const agargaon = "\u0986\u0997\u09BE\u09B0\u0997\u09BE\u0981\u0993";
  const found = matchStations(stations, agargaon);
  expect(found.map((match) => match.station.name)).toEqual(["Agargaon"]);
  expect(found[0]?.range).toBeNull();
  // "Mirpur" in Bangla is a part of two names.
  expect(names("\u09AE\u09BF\u09B0\u09AA\u09C1\u09B0")).toEqual(["Mirpur 11", "Mirpur 10"]);
});

test("planning#359 Bangla text compares as NFC, so a precomposed letter typed matches the stored name", () => {
  // Kazipara typed with U+09DC (precomposed RRA), as the DMTCL page itself writes it.
  const typed = "\u0995\u09BE\u099C\u09C0\u09AA\u09BE\u09DC\u09BE";
  expect(names(typed)).toEqual(["Kazipara"]);
  expect(normalizeName(typed)).toBe(
    normalizeName("\u0995\u09BE\u099C\u09C0\u09AA\u09BE\u09A1\u09BC\u09BE"),
  );
});

test("planning#359 Bangla digits read as ASCII digits; spaces, hyphens and zero-width joiners are ignored", () => {
  const mirpur = "\u09AE\u09BF\u09B0\u09AA\u09C1\u09B0";
  expect(names(`${mirpur}-\u09E7\u09E7`)).toEqual(["Mirpur 11"]);
  expect(names(`${mirpur} \u09E7\u09E6`)).toEqual(["Mirpur 10"]);
  expect(names(`${mirpur}10`)).toEqual(["Mirpur 10"]);
  expect(names("mirpur \u09E7\u09E7")).toEqual(["Mirpur 11"]);
  // Shewrapara with a zero-width joiner after the first letter, as some Bangla keyboards type it.
  expect(names("\u09B6\u200D\u09C7\u0993\u09A1\u09BC\u09BE\u09AA\u09BE\u09A1\u09BC\u09BE")).toEqual(
    ["Shewrapara"],
  );
});

test("planning#362 a vowel sign typed in two parts around a zero-width joiner equals the precomposed sign", () => {
  // U+09C7 U+200D U+09BE: the joiner would block NFC composition if it were removed after it.
  expect(normalizeName("\u09C7\u200D\u09BE")).toBe("\u09CB");
  expect(normalizeName("\u09AE\u09C7\u200C\u09BE")).toBe(normalizeName("\u09AE\u09CB"));
});

test("planning#359 common romanised spellings find their station", () => {
  expect(names("Motijhil")).toEqual(["Motijheel"]);
  expect(names("uttara centre")).toEqual(["Uttara Center"]);
  expect(names("Karwan Bazaar")).toEqual(["Karwan Bazar"]);
  expect(names("Pallobi")).toEqual(["Pallabi"]);
  expect(names("Sheorapara")).toEqual(["Shewrapara"]);
  expect(names("Bijoy Soroni")).toEqual(["Bijoy Sarani"]);
});
