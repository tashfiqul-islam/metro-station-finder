import { describe, expect, test } from "vitest";

import { baselineDataset, datasetProvenance } from "./dataset.ts";
import type { DatasetProvenance } from "./dataset.ts";
import { findNearestStation, resolveStation } from "./find-nearest.ts";
import { stationId } from "./station.ts";
import { validateDataset } from "./validate-dataset.ts";

const { stations, fares } = baselineDataset;

const legacyCoordinateLabels = [
  "Uttara North",
  "Uttara Center",
  "Uttara South",
  "Pallabi",
  "Mirpur 11",
  "Mirpur 10",
  "Kazipara",
  "Shewrapara",
  "Agaragaon",
  "Bijoy Sharani",
  "Farmagate",
  "Kawran Bazar",
  "Shahbagh",
  "Dhaka University",
  "Bangladesh Secretariat",
  "Motijheel",
];
const legacyFareLabels = [
  "Uttara North",
  "Uttara Center",
  "Uttara South",
  "Pallabi",
  "Mirpur - 11",
  "Mirpur - 10",
  "Kazipara",
  "Shewrapara",
  "Agargaon",
  "Bijoy Sharani",
  "Farmgate",
  "Karwan Bazar",
  "Shahbagh",
  "Dhaka University",
  "Bangladesh Secretariat",
  "Motijheel",
];

/** The legacy app's names and coordinates (af903d7, src/utils/constants.ts), in its order. */
const legacyStations = [
  ["uttara-north", "Uttara North", 23.869076247909604, 90.36749888965423],
  ["uttara-center", "Uttara Center", 23.859883689540986, 90.36556301505676],
  ["uttara-south", "Uttara South", 23.846047963992312, 90.36348791360157],
  ["pallabi", "Pallabi", 23.826621696895067, 90.36462316050813],
  ["mirpur-11", "Mirpur 11", 23.81948730985004, 90.36569306050733],
  ["mirpur-10", "Mirpur 10", 23.808676721197994, 90.36828918315457],
  ["kazipara", "Kazipara", 23.79997213706531, 90.37178936075442],
  ["shewrapara", "Shewrapara", 23.79073133067589, 90.37573063390592],
  ["agargaon", "Agargaon", 23.778528454849155, 90.38010541953432],
  ["bijoy-sharani", "Bijoy Sharani", 23.76767563448402, 90.38309390581901],
  ["farmgate", "Farmgate", 23.75934419275316, 90.38721707002716],
  ["karwan-bazar", "Karwan Bazar", 23.751352896226248, 90.39297658085276],
  ["shahbagh", "Shahbagh", 23.739700935527747, 90.39608626094417],
  ["dhaka-university", "Dhaka University", 23.73202420199298, 90.39661487611298],
  ["bangladesh-secretariat", "Bangladesh Secretariat", 23.730111326763332, 90.40669330669668],
  ["motijheel", "Motijheel", 23.728141228055236, 90.41934126299398],
] as const;

/** The legacy app's fare matrix (af903d7, src/services/fareCalculation.ts), row-major in the same order. */
const legacyFares: readonly (readonly number[])[] = [
  [0, 20, 20, 30, 30, 40, 40, 50, 60, 60, 70, 80, 80, 90, 90, 100],
  [20, 0, 20, 20, 30, 30, 40, 40, 50, 60, 60, 70, 80, 80, 90, 90],
  [20, 20, 0, 20, 20, 30, 30, 40, 40, 50, 60, 60, 70, 70, 80, 90],
  [30, 20, 20, 0, 20, 20, 20, 30, 30, 40, 50, 50, 60, 60, 70, 80],
  [30, 30, 20, 20, 0, 20, 20, 20, 30, 40, 40, 50, 50, 60, 70, 70],
  [40, 30, 30, 20, 20, 0, 20, 20, 20, 30, 30, 40, 50, 50, 60, 60],
  [40, 40, 30, 20, 20, 20, 0, 20, 20, 20, 30, 40, 40, 50, 50, 60],
  [50, 40, 40, 30, 20, 20, 20, 0, 20, 20, 20, 30, 40, 40, 50, 50],
  [60, 50, 40, 30, 30, 20, 20, 20, 0, 20, 20, 20, 30, 30, 40, 50],
  [60, 60, 50, 40, 40, 30, 20, 20, 20, 0, 20, 20, 20, 30, 40, 40],
  [70, 60, 60, 50, 40, 30, 30, 20, 20, 20, 0, 20, 20, 20, 30, 30],
  [80, 70, 60, 50, 50, 40, 40, 30, 20, 20, 20, 0, 20, 20, 20, 30],
  [80, 80, 70, 60, 50, 50, 40, 40, 30, 20, 20, 20, 0, 20, 20, 20],
  [90, 80, 70, 60, 60, 50, 50, 40, 30, 30, 20, 20, 20, 0, 20, 20],
  [90, 90, 80, 70, 70, 60, 50, 50, 40, 40, 30, 20, 20, 20, 0, 20],
  [100, 90, 90, 80, 70, 60, 60, 50, 50, 40, 30, 30, 20, 20, 20, 0],
];

/**
 * The only deliberate differences from the legacy values. Names: the DMTCL station list. Coordinate: OpenStreetMap
 * node 10294553601; the legacy point was 143 m north. Sources: docs/evidence/dhaka-mrt-line-6.md.
 */
const deviations = [
  { id: "bijoy-sharani", field: "name", legacy: "Bijoy Sharani", now: "Bijoy Sarani" },
  {
    id: "bijoy-sharani",
    field: "coordinate",
    legacy: { lat: 23.76767563448402, lng: 90.38309390581901 },
    now: { lat: 23.7663936, lng: 90.3830971 },
  },
  { id: "shahbagh", field: "name", legacy: "Shahbagh", now: "Shahbag" },
];

const aliasesById: Record<string, readonly string[]> = {
  "uttara-north": ["Uttora North"],
  "uttara-center": ["Uttara Centre", "Uttora Center"],
  "uttara-south": ["Uttora South"],
  pallabi: ["Pallobi"],
  "mirpur-11": ["Mirpur - 11"],
  "mirpur-10": ["Mirpur - 10"],
  kazipara: ["Kajipara"],
  shewrapara: ["Sheorapara"],
  agargaon: ["Agaragaon"],
  "bijoy-sharani": ["Bijoy Sharani", "Bijoy Sarawni", "Bijoy Soroni"],
  farmgate: ["Farmagate"],
  "karwan-bazar": ["Kawran Bazar", "Karwan Bazaar", "Kawran Bazaar"],
  shahbagh: ["Shahbagh"],
  "dhaka-university": ["DU"],
  "bangladesh-secretariat": ["Sachibalay"],
  motijheel: ["Motijhil"],
};

/** Google's place ID of each station, in line order (evidence S22): a swapped pair opens the wrong station. */
const placeIds = [
  "ChIJsSTh7GTDVTcRLQzIP_ssVPc",
  "ChIJQWhrBhjDVTcRn_2JVBaolKY",
  "ChIJeWKT_w7BVTcRzTRsArglSc8",
  "ChIJpczHt0PBVTcRAtmYmkIg9Ws",
  "ChIJn0Jfe2DBVTcRkoBL9aLvD6k",
  "ChIJVee3_3nBVTcRFTW8iUD7W9g",
  "ChIJF3Cpu_PBVTcRzvaGfpEtp8A",
  "ChIJv2e4LKzHVTcRHTcnQdOzZiM",
  "ChIJ6Z4jgqrHVTcRNDlmq0g-r3g",
  "ChIJo-1SbVfHVTcRSEac9ueOqUU",
  "ChIJMXAI4va5VTcRB5Z5EGPAczs",
  "ChIJ42_tXQC5VTcRmL7qgJ5JI9s",
  "ChIJvZzWQwC5VTcRWXujY-kVVfw",
  "ChIJG3BP0iK5VTcR2j-czE8kyOQ",
  "ChIJhZTnZdK5VTcRptXtAr6wuAY",
  "ChIJGUn2O8C5VTcRQr7nsm1YvAc",
];

/** The Bangla names on the DMTCL stations page, in line order, as NFC. */
const officialBangla = [
  "উত্তরা উত্তর",
  "উত্তরা সেন্টার",
  "উত্তরা দক্ষিণ",
  "পল্লবী",
  "মিরপুর-১১",
  "মিরপুর-১০",
  "কাজীপাড়া",
  "শেওড়াপাড়া",
  "আগারগাঁও",
  "বিজয় সরণি",
  "ফার্মগেট",
  "কারওয়ান বাজার",
  "শাহবাগ",
  "ঢাকা বিশ্ববিদ্যালয়",
  "বাংলাদেশ সচিবালয়",
  "মতিঝিল",
];

describe("baseline dataset", () => {
  test("is versioned and names its provenance", () => {
    expect(baselineDataset.version).toBe("baseline-v2");
    expect(baselineDataset.source).toContain("af903d7a2c1bf08165cfcf4a00ca0c0d73eedead");
  });

  test("passes the dataset validator", () => {
    expect(validateDataset(baselineDataset)).toEqual({ ok: true });
  });

  test("has 16 stations with unique ids, and no label shared by two stations", () => {
    expect(stations).toHaveLength(16);
    expect(new Set(stations.map((s) => s.id)).size).toBe(16);
    const labels = stations.flatMap((s) => [s.name, ...s.aliases]);
    expect(new Set(labels).size).toBe(labels.length);
  });

  test("fare table is 16x16 over the same station order, symmetric with a zero diagonal", () => {
    expect(fares.order).toEqual(stations.map((s) => s.id));
    expect(fares.amounts).toHaveLength(16);
    let cells = 0;
    fares.amounts.forEach((row, i) => {
      expect(row).toHaveLength(16);
      row.forEach((amount, j) => {
        cells += 1;
        expect(Number.isFinite(amount)).toBe(true);
        expect(fares.amounts[j]?.[i]).toBe(amount);
        expect(amount === 0).toBe(i === j);
      });
    });
    expect(cells).toBe(256);
  });

  test("every legacy label, from both legacy arrays, resolves to the station at its position", () => {
    stations.forEach((s, i) => {
      expect(resolveStation(stations, legacyCoordinateLabels[i] ?? "missing")).toBe(s);
      expect(resolveStation(stations, legacyFareLabels[i] ?? "missing")).toBe(s);
    });
  });

  test("equals the legacy snapshot except the three documented deviations", () => {
    const ids: string[] = stations.map((s) => s.id);
    expect(ids).toEqual(legacyStations.map(([id]) => id as string));
    const drift: unknown[] = [];
    legacyStations.forEach(([id, name, lat, lng], i) => {
      const s = stations[i];
      if (s?.name !== name) drift.push({ id, field: "name", legacy: name, now: s?.name });
      if (s?.coordinate.lat !== lat || s.coordinate.lng !== lng)
        drift.push({ id, field: "coordinate", legacy: { lat, lng }, now: s?.coordinate });
    });
    expect(drift).toEqual(deviations);
    expect(deviations).toHaveLength(3);
  });

  test("all 256 fare cells equal the legacy matrix, with no fare deviation", () => {
    expect(fares.amounts.map((row) => Array.from(row))).toEqual(
      legacyFares.map((row) => Array.from(row)),
    );
  });

  test("every station has its own Google Maps name and place ID", () => {
    // The station ids and their order are pinned by the legacy snapshot test, so this pins each pair.
    expect(stations.map((s) => s.maps.placeId)).toEqual(placeIds);
    expect(new Set(placeIds).size).toBe(16);
    for (const id of placeIds) expect(id).toMatch(/^ChIJ[\w-]{23}$/u);
    for (const s of stations) expect(s.maps.name.trim()).not.toBe("");
    expect(stations[15]?.maps).toEqual({
      name: "Motijheel Metro Rail Station",
      placeId: "ChIJGUn2O8C5VTcRQr7nsm1YvAc",
    });
  });

  test("aliases are exactly the reviewed set", () => {
    for (const s of stations) expect([...s.aliases]).toEqual([...(aliasesById[s.id] ?? [])]);
  });

  test("every station has its official Bangla name, stored as NFC", () => {
    expect(stations.map((s) => s.bn)).toEqual(officialBangla);
    for (const s of stations) expect(s.bn).toBe(s.bn?.normalize("NFC"));
    // The page itself writes U+09DC and U+09DF, which NFC decomposes: the stored text must not.
    expect(stations.some((s) => /[\u09DC\u09DD\u09DF]/u.test(s.bn ?? ""))).toBe(false);
  });

  test("the legacy Bijoy Sarani point still maps to that station", () => {
    const near = findNearestStation(stations, { lat: 23.76767563448402, lng: 90.38309390581901 });
    expect(near.kind === "nearest" ? near.station.id : near.kind).toBe(stationId("bijoy-sharani"));
  });

  test("every station is its own nearest station at distance zero", () => {
    for (const s of stations) {
      const result = findNearestStation(stations, s.coordinate);
      expect(result.kind === "nearest" && result.station.id).toBe(s.id);
      expect(result.kind === "nearest" ? Number(result.distance) : -1).toBe(0);
    }
  });
});

describe("dataset provenance (docs/evidence/dhaka-mrt-line-6.md)", () => {
  test("records the fare notice, operator and coordinate sources, and nothing guessed", () => {
    const expected: DatasetProvenance = {
      fares: {
        setBy: "DTCA",
        noticeDate: "2022-09-08",
        effectiveDate: null,
        cellsMatchingOfficialTable: 256,
        cellsCompared: 256,
        officialTableRetrieved: "2026-11-05",
      },
      discounts: {
        cardPercentOff: 10,
        concessionPercentOff: 25,
        concessionTableSigned: "2026-05-25",
      },
      operator: { name: "DMTCL", firstServiceDate: "2022-12-28" },
      coordinates: {
        sources: ["OpenStreetMap", "Wikidata"],
        maxDistanceMeters: 150,
        officialSource: null,
      },
    };
    expect(datasetProvenance).toEqual(expected);
  });
});
