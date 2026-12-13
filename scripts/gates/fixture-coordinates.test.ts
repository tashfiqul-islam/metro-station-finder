import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { baselineDataset } from "../../packages/core/src/stations/dataset.ts";
import { cleanGitEnv } from "../lib/git-env.ts";
import {
  coordinateGateMain,
  coordinateHits,
  isFixtureFile,
  SYNTHETIC,
} from "./fixture-coordinates.ts";

// The planted points are built from parts so this file holds no coordinate pair of its own.
const pair = (lat: string, lng: string, glue = ", "): string => `${lat}${glue}${lng}`;
const PLANTED = { lat: ["23", "7123"].join("."), lng: ["90", "4012"].join(".") };
const lines = (text: string): number[] => coordinateHits(text);

test("METRO-201 a coordinate pair inside Dhaka that is no station point is found in every format", () => {
  const { lat, lng } = PLANTED;
  expect(lines(`const p = { lat: ${lat}, lng: ${lng} };`)).toEqual([1]);
  expect(lines(`const p = { latitude: ${lat}, longitude: ${lng}, accuracy: 20 };`)).toEqual([1]);
  expect(lines(`const p = { "lat": ${lat}, "lng": ${lng} };`)).toEqual([1]);
  expect(lines(`fakePosition(${pair(lat, lng)}, 20);`)).toEqual([1]);
  expect(lines(`const p = [${pair(lat, lng)}];`)).toEqual([1]);
  expect(lines(`const p = [${pair(lng, lat)}];`)).toEqual([1]);
  expect(lines(`goto("/?lat=${lat}&lng=${lng}");`)).toEqual([1]);
  expect(lines(`goto("/x?q=${pair(lat, lng, ",")}");`)).toEqual([1]);
  expect(lines(`a\nconst p = {\n  lat: ${lat},\n  lng: ${lng},\n};`)).toEqual([3]);
});

test("METRO-201 an encoded comma, quoted numbers and one key between the pair are found", () => {
  const { lat, lng } = PLANTED;
  expect(lines(`goto("/x?from=${pair(lat, lng, "%2C")}");`)).toEqual([1]);
  expect(lines(`goto("/x?from=${pair(lat, lng, "%2c")}");`)).toEqual([1]);
  expect(lines(`a\ngoto("/x?from=${pair(lat, lng, "%2C")}");`)).toEqual([2]);
  expect(lines(`const p = ["${lat}", "${lng}"];`)).toEqual([1]);
  expect(lines(`const p = { lat: "${lat}", lng: '${lng}' };`)).toEqual([1]);
  expect(lines(`const p = { lat: ${lat}, accuracy: 20, lng: ${lng} };`)).toEqual([1]);
  expect(lines(`const p = { lat: ${lat}, accuracy: 20.5, lng: ${lng} };`)).toEqual([1]);
});

test("METRO-201 numbers in separate statements or items are not joined into a pair", () => {
  const { lat, lng } = PLANTED;
  expect(lines(`expect(a).toBe(${lat});\nexpect(b).toBe(${lng});`)).toEqual([]);
  expect(lines(`f(${lat}, 1, 2);\ng({ lng: ${lng} });`)).toEqual([]);
  expect(lines(`{ lat: ${lat}, accuracy: 20, speed: 3, lng: ${lng} }`)).toEqual([]);
  // A station's longitude followed by the next station's latitude is no pair of its own.
  expect(lines('["23.87", "90.367", "23.728", "90.419"]')).toEqual([]);
});

test("METRO-201 station points, 6-decimal station points and synthetic points pass", () => {
  for (const station of baselineDataset.stations) {
    const { lat, lng } = station.coordinate;
    expect(lines(`{ lat: ${lat}, lng: ${lng} }`)).toEqual([]);
    expect(lines(`destination=${lat.toFixed(6)},${lng.toFixed(6)}`)).toEqual([]);
  }
  for (const [lat, lng] of SYNTHETIC) expect(lines(`{ lat: ${lat}, lng: ${lng} }`)).toEqual([]);
  expect(SYNTHETIC.length).toBeLessThanOrEqual(20);
});

test("METRO-201 numbers that are no pair, or lie outside the Dhaka box, pass", () => {
  expect(lines(`expect(north).toBeGreaterThan(${PLANTED.lat});`)).toEqual([]);
  expect(lines(`const p = { lat: ${PLANTED.lat} };`)).toEqual([]);
  expect(lines(`{ lat: ${PLANTED.lat}, accuracy: 20.5, lng: 1 }`)).toEqual([]);
  expect(lines(`{ lat: ${pair("51.5074", "-0.1278", ", lng: ")} }`)).toEqual([]);
  expect(lines(`{ lat: ${pair("22.3569", "91.7832", ", lng: ")} }`)).toEqual([]);
  expect(lines(`version ${pair(PLANTED.lat, PLANTED.lng, ".")}.1`)).toEqual([]);
});

test("METRO-201 only tests, e2e files and fixtures are scanned", () => {
  for (const path of [
    "apps/web/src/a.test.tsx",
    "packages/core/src/geo/b.test.ts",
    "e2e/location.e2e.ts",
    "e2e/fixtures.ts",
    "e2e/maps-stub.ts",
    "apps/web/src/features/nearest-station/geolocation-fakes.ts",
    "apps/web/vitest.setup.ts",
    "apps/web/src/a.spec.tsx",
    "scripts/lib/fake-gh.ts",
    "apps/web/src/features/x/geolocation-fakes.test.ts",
    "packages/x/fixtures/stations.json",
    "scripts/lib/test-support.ts",
  ])
    expect(isFixtureFile(path)).toBe(true);
  for (const path of [
    "packages/core/src/stations/dataset.ts",
    "apps/web/src/main.tsx",
    "docs/product/a.md",
    "docs/agents/setup.md",
  ])
    expect(isFixtureFile(path)).toBe(false);
});

/** Read through a function so TypeScript does not narrow it to the value just assigned. */
function currentExit(): number | string | null | undefined {
  return process.exitCode;
}

const root = resolve(import.meta.dir, "..", "..");

/** Runs the process entry in this process and returns what it printed and the exit code it set. */
function runGate(directory: string): { errors: string[]; logs: string[]; exitCode: number } {
  const errors: string[] = [];
  const logs: string[] = [];
  const error = jest.spyOn(console, "error").mockImplementation((line: string) => {
    errors.push(line);
  });
  const log = jest.spyOn(console, "log").mockImplementation((line: string) => {
    logs.push(line);
  });
  const previous = process.exitCode;
  process.exitCode = 0;
  try {
    coordinateGateMain([directory]);
    return { errors, logs, exitCode: Number(currentExit()) };
  } finally {
    error.mockRestore();
    log.mockRestore();
    process.exitCode = previous ?? 0;
  }
}

test("METRO-201 the gate fails a planted coordinate in a test file and names the line", async () => {
  const dir = await mkdtemp(join(tmpdir(), "metro201-"));
  try {
    const git = (...args: string[]) =>
      Bun.spawnSync(["git", "-C", dir, ...args], { env: cleanGitEnv() }).exitCode;
    expect(git("init", "-q")).toBe(0);
    await writeFile(join(dir, "clean.test.ts"), "const a = 1;\n");
    await writeFile(join(dir, "gone.test.ts"), "const a = 1;\n");
    expect(git("add", "gone.test.ts")).toBe(0);
    await rm(join(dir, "gone.test.ts"));
    await writeFile(
      join(dir, "product.ts"),
      `const p = { lat: ${PLANTED.lat}, lng: ${PLANTED.lng} };\n`,
    );
    const clean = runGate(dir);
    expect(clean).toEqual({ errors: [], logs: ["Fixture coordinates ok: 1 files"], exitCode: 0 });
    await writeFile(
      join(dir, "planted.test.ts"),
      `const a = 1;\nconst p = { lat: ${PLANTED.lat}, lng: ${PLANTED.lng} };\n`,
    );
    const failed = runGate(dir);
    expect(failed.exitCode).toBe(1);
    expect(failed.errors).toHaveLength(1);
    expect(failed.errors[0]).toStartWith("planted.test.ts:2:");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 30000);

test("METRO-201 the repository holds no fixture coordinate outside the stations and the allowlist", () => {
  const started = performance.now();
  const result = runGate(root);
  expect(result.errors).toEqual([]);
  expect(result.exitCode).toBe(0);
  expect(performance.now() - started).toBeLessThan(2000);
});
