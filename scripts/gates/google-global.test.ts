import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { isRecord } from "../lib/guards.ts";

/**
 * METRO-88, planning#340: Google stays inside apps/web/src/adapters/maps. The oxlint rules in .oxlintrc.json catch
 * the ambient global in values; a type-only `google.maps.X` is not a value, so the text scan below covers it and
 * every other source tree (apps/api and packages load no google.maps types, so the scan is their proof too).
 */
const root = resolve(import.meta.dir, "..", "..");
const ADAPTER = "apps/web/src/adapters/maps/";
const GOOGLE_TEXT =
  /\bgoogle\.maps\b|\b(?:window|globalThis|self)\s*(?:\.\s*google\b|\[\s*["'`]google["'`]\s*\])/u;

const PROBE = [
  "export const a = new google.maps.LatLngBounds();",
  "export const b = window.google;",
  "export const c = globalThis.google;",
  "export const d = self.google;",
  'export const e = window["google"];',
  "export const f = globalThis['google'];",
  "export const g = self[`google`];",
  "export let m: google.maps.Map | undefined;",
  "export const googleLike = 1; // mentions Google in prose",
].join("\n");

test("METRO-88 oxlint flags every value use of the Google global outside the adapter, and none inside it", () => {
  // The two Google overrides of the real config, without type-aware linting (which needs the repository's tsconfig).
  const config: unknown = Bun.JSONC.parse(readFileSync(join(root, ".oxlintrc.json"), "utf8"));
  const overrides = (
    isRecord(config) && Array.isArray(config["overrides"]) ? config["overrides"] : []
  ).filter(
    (entry: unknown) =>
      isRecord(entry) && JSON.stringify(entry["rules"]).includes("no-restricted-properties"),
  );
  expect(overrides).toHaveLength(2);
  const dir = mkdtempSync(join(tmpdir(), "google-global-"));
  try {
    writeFileSync(join(dir, ".oxlintrc.json"), JSON.stringify({ overrides }));
    for (const folder of ["apps/web/src/features/x", "apps/web/src/adapters/maps"]) {
      mkdirSync(join(dir, folder), { recursive: true });
      writeFileSync(join(dir, folder, "probe.ts"), PROBE);
    }
    const run = Bun.spawnSync(
      [
        join(root, "node_modules", ".bin", process.platform === "win32" ? "oxlint.exe" : "oxlint"),
        "-c",
        ".oxlintrc.json",
        "--format=unix",
        "apps",
      ],
      { cwd: dir },
    );
    const flagged = [
      ...run.stdout
        .toString()
        .matchAll(/^(apps\/\S+?):(\d+):\d+: .*no-restricted-(?:globals|properties)/gmu),
    ].map((match) => `${String(match[1]).replaceAll("\\", "/")}:${String(match[2])}`);
    expect(flagged).toEqual(
      [1, 2, 3, 4, 5, 6, 7].map((line) => `apps/web/src/features/x/probe.ts:${line}`),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("METRO-88 the text scan catches the type-only form oxlint cannot see, and no source outside the adapter uses Google", () => {
  expect(PROBE.split("\n").map((line) => GOOGLE_TEXT.test(line))).toEqual([
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    false,
  ]);
  const sources = [
    "apps/web/src",
    "apps/api/src",
    "packages/core/src",
    "packages/contracts/src",
  ].flatMap((folder) =>
    readdirSync(join(root, folder), { recursive: true, encoding: "utf8" })
      .map((name) => `${folder}/${name.replaceAll("\\", "/")}`)
      .filter((path) => /\.tsx?$/u.test(path) && !path.startsWith(ADAPTER)),
  );
  expect(sources.length).toBeGreaterThan(20);
  expect(
    sources.filter((path) => GOOGLE_TEXT.test(readFileSync(join(root, path), "utf8"))),
  ).toEqual([]);
});
