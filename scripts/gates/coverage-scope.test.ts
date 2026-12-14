import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expectRejection } from "../lib/test-support";
import {
  coverageScopeMain,
  EXEMPT_PRODUCT_SOURCES,
  isProductSource,
  trackedFiles,
  unmeasuredProductSources,
} from "./coverage-scope";

afterEach(() => {
  process.exitCode = 0;
});

const lcov = (...files: string[]) => files.map((file) => `SF:${file}\nend_of_record\n`).join("");

test("FND-T1 product source means non-test TypeScript under apps/*/src and packages/*/src", () => {
  for (const file of [
    "apps/api/src/app.ts",
    "apps/web/src/AppRoutes.tsx",
    "packages/core/src/geo/distance.ts",
  ])
    expect(isProductSource(file)).toBe(true);
  for (const file of [
    "apps/api/src/app.test.ts",
    "apps/web/src/AppRoutes.test.tsx",
    "apps/api/worker-configuration.d.ts",
    "scripts/gates/links.ts",
    "e2e/fixtures.ts",
    "apps/web/vite.config.ts",
  ])
    expect(isProductSource(file)).toBe(false);
});

test("FND-T1 a product source file that no test loads is reported; backslash or absolute lcov paths still match", () => {
  const files = ["apps/api/src/app.ts", "apps/api/src/forgotten.ts"];
  for (const entry of [
    "apps/api/src/app.ts",
    "apps/api\\src\\app.ts",
    "D:\\repo\\apps\\api\\src\\app.ts",
  ])
    expect(unmeasuredProductSources(lcov(entry), files, []), entry).toEqual([
      "apps/api/src/forgotten.ts",
    ]);
});

test("FND-T1 documented exemptions are the only files allowed to stay unmeasured", () => {
  expect(new Set(EXEMPT_PRODUCT_SOURCES.map(([file]) => file))).toEqual(
    new Set(["packages/core/src/fares/fare-matrix.ts", "packages/core/src/index.ts"]),
  );
  for (const [, reason] of EXEMPT_PRODUCT_SOURCES) expect(reason.length).toBeGreaterThan(10);
  const exempt = EXEMPT_PRODUCT_SOURCES.map(([file]) => file);
  expect(
    unmeasuredProductSources(lcov(), ["packages/core/src/fares/fare-matrix.ts"], exempt),
  ).toEqual([]);
  // An executable core module is not exempt, so it is reported when unmeasured.
  expect(unmeasuredProductSources(lcov(), ["packages/core/src/geo/distance.ts"], exempt)).toEqual([
    "packages/core/src/geo/distance.ts",
  ]);
});

// METRO-176: istanbul counts no statement for `export ... from` lines, so the core barrel never appears in the
// report. It stays exempt only while it has nothing to measure: any other line fails here, so code added to the
// barrel is measured by the gate instead of hiding behind the exemption.
test("METRO-176 the exempt core barrel holds only re-export lines", async () => {
  const source = await readFile("packages/core/src/index.ts", "utf8");
  const lines = source.split(/\r?\n/u).filter((line) => line.trim() !== "");
  expect(lines.length).toBeGreaterThan(0);
  for (const line of lines) expect(line).toMatch(/^export (?:type )?\{[^}]+\} from "[^"]+";$/u);
});

test("FND-T1 the CLI fails visibly for a missing lcov file and an unmeasured file, and passes once Vitest measures it", async () => {
  const error = jest.spyOn(console, "error").mockImplementation(() => {});
  const log = jest.spyOn(console, "log").mockImplementation(() => {});
  const root = await mkdtemp(join(tmpdir(), "metro-scope-"));
  const files = ["apps/api/src/app.ts", "packages/core/src/a.ts"];
  try {
    await expectRejection(coverageScopeMain(root, files), "coverage/vitest/lcov.info");
    await mkdir(join(root, "coverage", "vitest"), { recursive: true });
    // Bun only runs scripts/ now, so its report does not count: a product file listed there alone is unmeasured.
    await writeFile(join(root, "coverage", "lcov.info"), lcov("packages/core/src/a.ts"));
    await writeFile(join(root, "coverage", "vitest", "lcov.info"), lcov("apps/api/src/app.ts"));
    await coverageScopeMain(root, files);
    expect(process.exitCode).toBe(1);
    expect(String(error.mock.calls[0]?.[0])).toContain("packages/core/src/a.ts");
    process.exitCode = 0;
    await writeFile(join(root, "coverage", "vitest", "lcov.info"), lcov(...files));
    await coverageScopeMain(root, files);
    expect(process.exitCode ?? 0).toBe(0);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("Coverage scope ok"));
  } finally {
    error.mockRestore();
    log.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
});

test("FND-T1 trackedFiles lists the files Git tracks", () => {
  const files = trackedFiles(process.cwd());
  expect(files).toContain("package.json");
  expect(files).toContain("scripts/gates/coverage-scope.ts");
});
