import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The public entry would pull all of core into the per-file coverage gate; this is the one data module.
import { baselineDataset } from "../../packages/core/src/stations/dataset.ts";
import { cleanGitEnv } from "../lib/git-env.ts";

/**
 * METRO-201: tests, e2e files and fixtures hold no coordinate pair inside the Dhaka box except a station point
 * of the dataset or a synthetic point below (docs/agents/security.md: synthetic data only, no real locations).
 * A pair is two decimals, latitude then longitude or the reverse, joined by `,` `&` or space and an optional
 * `key:` or `key=`. shortcut: a pair split across two statements (`const lat = ...; const lng = ...`) is not
 * seen; add a rule when one appears.
 */
const LAT: readonly [number, number] = [23.5, 24.1];
const LNG: readonly [number, number] = [90.1, 90.7];

/**
 * The only allowed non-station points, all of them rounded (four decimals is 11 m) or public: 23.8103, 90.4125
 * is the published city centre, and the last two are the old and the Wikidata Bijoy Sarani points that
 * `dataset.test.ts` keeps for its METRO-67 regression. None names an address. Adding a point is a gate-policy change.
 */
export const SYNTHETIC: readonly (readonly [lat: number, lng: number])[] = [
  [23.8, 90.4],
  [23.7, 90.4],
  [23.7, 90.41],
  [23.8, 90.3],
  [23.73, 90.4],
  [23.75, 90.39],
  [23.81, 90.41],
  [23.87, 90.367],
  [23.89, 90.33],
  [23.7, 90.47],
  [23.728, 90.419],
  [23.869, 90.367],
  [23.8103, 90.4125],
  [23.8123, 90.4123],
  [23.76767563448402, 90.38309390581901],
  [23.766614, 90.383084],
];

const micro = (value: number): number => Math.round(value * 1e6);
const key = (lat: number, lng: number): string => `${micro(lat)},${micro(lng)}`;
const KNOWN: ReadonlySet<string> = new Set([
  ...baselineDataset.stations.map(({ coordinate }) => key(coordinate.lat, coordinate.lng)),
  ...SYNTHETIC.map(([lat, lng]) => key(lat, lng)),
]);

const within = (value: number, [low, high]: readonly [number, number]): boolean =>
  value >= low && value <= high;

const PAIR =
  /(?<![\d.])(\d{2,3}\.\d+)(?![\d.])[\s,&]*(?:["']?[A-Za-z_]\w*["']?\s*[:=]\s*)?(\d{2,3}\.\d+)(?![\d]|\.\d)/gu;

/** Lines (1-based) holding a Dhaka-box pair that is neither a station point nor synthetic. */
export function coordinateHits(text: string): number[] {
  const lines: number[] = [];
  const pair = new RegExp(PAIR.source, "gu");
  for (let match = pair.exec(text); match !== null; match = pair.exec(text)) {
    const first = Number(match[1]);
    const second = Number(match[2]);
    // The next pair may start at this pair's second number.
    pair.lastIndex = match.index + (match[1] ?? "").length;
    const [lat, lng] = within(first, LAT) ? [first, second] : [second, first];
    if (!within(lat, LAT) || !within(lng, LNG) || KNOWN.has(key(lat, lng))) continue;
    lines.push(text.slice(0, match.index).split("\n").length);
  }
  return lines;
}

/** Test, e2e and fixture files: where invented data lives. Product source is out of scope. */
export function isFixtureFile(path: string): boolean {
  return /\.(?:test|e2e)\.[cm]?[jt]sx?$|^e2e\/|(?:^|\/)(?:__)?fixtures?(?:__)?(?:\/|\.)|test-support/u.test(
    path,
  );
}

/** Process entry: checks the repository at the first argument, or the one holding this script. */
export function coordinateGateMain(args: readonly string[]): void {
  const root = resolve(args[0] ?? fileURLToPath(new URL("../..", import.meta.url)));
  const files = execFileSync(
    "git",
    ["-C", root, "ls-files", "--cached", "--others", "--exclude-standard", "-z"],
    { encoding: "utf8", env: cleanGitEnv() },
  )
    .split("\0")
    .filter(isFixtureFile)
    // A tracked file deleted in the working tree is not a fixture any more.
    .filter((file) => existsSync(join(root, file)));
  let found = 0;
  for (const file of files) {
    for (const line of coordinateHits(readFileSync(join(root, file), "utf8"))) {
      console.error(
        `${file}:${line}: coordinate pair inside Dhaka that is no station point or synthetic point`,
      );
      found += 1;
    }
  }
  if (found > 0) process.exitCode = 1;
  else console.log(`Fixture coordinates ok: ${files.length} files`);
}

if (import.meta.main) coordinateGateMain(process.argv.slice(2));
