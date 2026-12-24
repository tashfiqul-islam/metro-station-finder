import { stationId } from "./station.ts";
import type { MapsPlace, Station } from "./station.ts";
import type { StationDataset } from "./validate-dataset.ts";

function station(
  id: string,
  name: string,
  bn: string,
  lat: number,
  lng: number,
  aliases: readonly string[],
  maps: MapsPlace,
): Station {
  return { id: stationId(id), name, bn, coordinate: { lat, lng }, aliases, maps };
}

/**
 * Baseline dataset v2: the 16 stations and 16x16 fare matrix of legacy commit
 * af903d7a2c1bf08165cfcf4a00ca0c0d73eedead (src/utils/constants.ts, src/services/fareCalculation.ts),
 * copied without change except for stable ids, reviewed aliases and three METRO-67 corrections
 * (docs/evidence/dhaka-mrt-line-6.md): display names "Shahbag" and "Bijoy Sarani" (the legacy
 * spellings stay as aliases, with DMTCL's "Bijoy Sarawni"), and the Bijoy Sarani coordinate, taken
 * from OpenStreetMap node 10294553601 (retrieved 2026-11-05). Array order is the legacy order and
 * is the tie-break order. v1 was the uncorrected copy. Publisher and notice date are recorded in `datasetProvenance`.
 * The Google Maps names and place IDs (planning#371) come from Google's Autocomplete, read 2026-12-24, each checked by
 * its distance from our coordinate (evidence S22).
 */
const stations: readonly Station[] = [
  station(
    "uttara-north",
    "Uttara North",
    "উত্তরা উত্তর",
    23.869076247909604,
    90.36749888965423,
    ["Uttora North"],
    { name: "Uttara North Metro Rail Station", placeId: "ChIJsSTh7GTDVTcRLQzIP_ssVPc" },
  ),
  station(
    "uttara-center",
    "Uttara Center",
    "উত্তরা সেন্টার",
    23.859883689540986,
    90.36556301505676,
    ["Uttara Centre", "Uttora Center"],
    { name: "Uttara Center Metro Station", placeId: "ChIJQWhrBhjDVTcRn_2JVBaolKY" },
  ),
  station(
    "uttara-south",
    "Uttara South",
    "উত্তরা দক্ষিণ",
    23.846047963992312,
    90.36348791360157,
    ["Uttora South"],
    { name: "Uttara South metro station", placeId: "ChIJeWKT_w7BVTcRzTRsArglSc8" },
  ),
  station("pallabi", "Pallabi", "পল্লবী", 23.826621696895067, 90.36462316050813, ["Pallobi"], {
    name: "Pallabi Metro Rail Station",
    placeId: "ChIJpczHt0PBVTcRAtmYmkIg9Ws",
  }),
  station(
    "mirpur-11",
    "Mirpur 11",
    "মিরপুর-১১",
    23.81948730985004,
    90.36569306050733,
    ["Mirpur - 11"],
    { name: "Mirpur 11 Metro Station", placeId: "ChIJn0Jfe2DBVTcRkoBL9aLvD6k" },
  ),
  station(
    "mirpur-10",
    "Mirpur 10",
    "মিরপুর-১০",
    23.808676721197994,
    90.36828918315457,
    ["Mirpur - 10"],
    { name: "MRT6 Mirpur-10 Metro Rail Station", placeId: "ChIJVee3_3nBVTcRFTW8iUD7W9g" },
  ),
  station("kazipara", "Kazipara", "কাজীপাড়া", 23.79997213706531, 90.37178936075442, ["Kajipara"], {
    name: "Kazipara Metro Rail Station",
    placeId: "ChIJF3Cpu_PBVTcRzvaGfpEtp8A",
  }),
  station(
    "shewrapara",
    "Shewrapara",
    "শেওড়াপাড়া",
    23.79073133067589,
    90.37573063390592,
    ["Sheorapara"],
    { name: "Shewrapara Metro Rail Station", placeId: "ChIJv2e4LKzHVTcRHTcnQdOzZiM" },
  ),
  station("agargaon", "Agargaon", "আগারগাঁও", 23.778528454849155, 90.38010541953432, ["Agaragaon"], {
    name: "Agargaon Metrorail Station",
    placeId: "ChIJ6Z4jgqrHVTcRNDlmq0g-r3g",
  }),
  station(
    "bijoy-sharani",
    "Bijoy Sarani",
    "বিজয় সরণি",
    23.7663936,
    90.3830971,
    ["Bijoy Sharani", "Bijoy Sarawni", "Bijoy Soroni"],
    { name: "Bijoy Sarani", placeId: "ChIJo-1SbVfHVTcRSEac9ueOqUU" },
  ),
  station("farmgate", "Farmgate", "ফার্মগেট", 23.75934419275316, 90.38721707002716, ["Farmagate"], {
    name: "Farmgate Metro Rail Station",
    placeId: "ChIJMXAI4va5VTcRB5Z5EGPAczs",
  }),
  station(
    "karwan-bazar",
    "Karwan Bazar",
    "কারওয়ান বাজার",
    23.751352896226248,
    90.39297658085276,
    ["Kawran Bazar", "Karwan Bazaar", "Kawran Bazaar"],
    { name: "Karwan Bazar Metro Rail Station", placeId: "ChIJ42_tXQC5VTcRmL7qgJ5JI9s" },
  ),
  station("shahbagh", "Shahbag", "শাহবাগ", 23.739700935527747, 90.39608626094417, ["Shahbagh"], {
    name: "Shahbag Metro Rail Station",
    placeId: "ChIJvZzWQwC5VTcRWXujY-kVVfw",
  }),
  station(
    "dhaka-university",
    "Dhaka University",
    "ঢাকা বিশ্ববিদ্যালয়",
    23.73202420199298,
    90.39661487611298,
    ["DU"],
    { name: "Dhaka University Metro Rail Station TSC", placeId: "ChIJG3BP0iK5VTcR2j-czE8kyOQ" },
  ),
  station(
    "bangladesh-secretariat",
    "Bangladesh Secretariat",
    "বাংলাদেশ সচিবালয়",
    23.730111326763332,
    90.40669330669668,
    ["Sachibalay"],
    { name: "Bangladesh Secretariat Metro Station", placeId: "ChIJhZTnZdK5VTcRptXtAr6wuAY" },
  ),
  station("motijheel", "Motijheel", "মতিঝিল", 23.728141228055236, 90.41934126299398, ["Motijhil"], {
    name: "Motijheel Metro Rail Station",
    placeId: "ChIJGUn2O8C5VTcRQr7nsm1YvAc",
  }),
];

const amounts: readonly (readonly number[])[] = [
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

export const baselineDataset: StationDataset = {
  version: "baseline-v2",
  source: "legacy commit af903d7a2c1bf08165cfcf4a00ca0c0d73eedead",
  stations,
  fares: { order: stations.map((s) => s.id), amounts },
};

/**
 * Where the dataset values come from. Filled in only from docs/evidence/dhaka-mrt-line-6.md (METRO-65,
 * retrieved 2026-11-05). A value the evidence does not give is `null`, never a guess.
 */
export interface DatasetProvenance {
  readonly fares: {
    /** Authority that set the fares. */
    readonly setBy: "DTCA";
    /** Date of the DTCA fare notice (ISO 8601). */
    readonly noticeDate: string;
    /** The notice states no separate effective date. */
    readonly effectiveDate: string | null;
    readonly cellsMatchingOfficialTable: number;
    readonly cellsCompared: number;
    /** Date the official table was retrieved for the comparison (ISO 8601). */
    readonly officialTableRetrieved: string;
  };
  /** The discounts `cardFare` and `concessionFare` apply, and the documents that set them. */
  readonly discounts: {
    /** DTCA notice of 8 September 2022, clause (gha): 10% off by smart card (MRT Pass or Rapid Pass). */
    readonly cardPercentOff: 10;
    /** DMTCL concession fare table for seniors (65+) and passengers with disabilities. */
    readonly concessionPercentOff: 25;
    /** Date the DMTCL officers signed the concession table (ISO 8601). */
    readonly concessionTableSigned: string;
  };
  readonly operator: {
    readonly name: "DMTCL";
    /** First section opened (DMTCL FAQ), ISO 8601. */
    readonly firstServiceDate: string;
  };
  readonly coordinates: {
    readonly sources: readonly ["OpenStreetMap", "Wikidata"];
    /** Every station coordinate is within this many metres of both sources. */
    readonly maxDistanceMeters: number;
    /** No official coordinate source exists. */
    readonly officialSource: string | null;
  };
}

/** Frozen at every level: the app shows these dates, so a caller must not be able to change them. */
export const datasetProvenance: DatasetProvenance = Object.freeze({
  fares: Object.freeze({
    // DTCA notice dated 8 September 2022 (evidence S3, Primary); the notice gives no effective date.
    setBy: "DTCA",
    noticeDate: "2022-09-08",
    effectiveDate: null,
    // All 256 cells of the 16 x 16 matrix equal the official table (comparison run 2026-11-05).
    cellsMatchingOfficialTable: 256,
    cellsCompared: 256,
    officialTableRetrieved: "2026-11-05",
  }),
  discounts: Object.freeze({
    // DTCA notice 8 September 2022 clause (gha) (evidence S3) and DMTCL Fare Collection Guidelines 2a and 5b (evidence
    // S4): 10% off with the MRT Pass. DTCA Rapid Pass site (evidence S21, rapidpass.com.bd, read 2026-12-23): 10% off
    // every metro rail journey with Rapid Pass. DMTCL concession table signed 25.05.2026 (evidence S5): 25% off for
    // seniors (65+) and passengers with disabilities, superseding the guideline's 15% for disabilities.
    cardPercentOff: 10,
    concessionPercentOff: 25,
    concessionTableSigned: "2026-05-25",
  }),
  operator: Object.freeze({
    // Dhaka Mass Transit Company Limited; first section (Uttara North to Agargaon) opened 28 December 2022.
    name: "DMTCL",
    firstServiceDate: "2022-12-28",
  }),
  coordinates: Object.freeze({
    // OpenStreetMap and Wikidata (Secondary); every station within 150 m of both. No official source.
    sources: Object.freeze(["OpenStreetMap", "Wikidata"] as const),
    maxDistanceMeters: 150,
    officialSource: null,
  }),
});
