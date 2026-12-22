import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix, resolve } from "node:path";

const root = resolve(import.meta.dir, "..", "..");
const read = (file: string) => readFile(join(root, file), "utf8");

/** Every `.e2e.ts` file under `dir`, at any depth, as a forward-slash path relative to `dir`. */
const specFiles = async (dir: string) =>
  (await readdir(dir, { recursive: true }))
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(".e2e.ts"));

/**
 * Why `spec` (a path relative to e2e/) does not take `test` from e2e/fixtures.ts, or null when it does.
 * A positive rule: a helper that re-exports `test` from @playwright/test would skip the auto guard.
 */
const fixtureImportProblem = (spec: string, text: string) => {
  let fromFixtures = false;
  // shortcut: line-anchored matching passes imports hidden in block comments or template literals; upgrade to a real parser if a spec ever needs it.
  for (const match of text.matchAll(/^import\s+\{([^}]*)\}\s+from\s+"(\.{1,2}\/[^"]*)";/gmu)) {
    const names = (match[1] ?? "").split(",").map((name) => name.trim().split(/\s+as\s+/u)[0]);
    if (!names.includes("test")) continue;
    if (posix.join(posix.dirname(spec), match[2] ?? "") !== "fixtures") {
      return `${spec} imports test from ${match[2] ?? ""}, not e2e/fixtures.ts`;
    }
    fromFixtures = true;
  }
  return fromFixtures ? null : `${spec} does not import test from e2e/fixtures.ts`;
};

// The auto guard in e2e/fixtures.ts fails any test whose page URL carries a position (ADR-0009), so every spec must run under it.
test("planning#286 every e2e spec takes test from ./fixtures, so the auto guard in e2e/fixtures.ts runs for it", async () => {
  const specs = await specFiles(join(root, "e2e"));
  expect(specs.length).toBeGreaterThan(0);
  for (const file of specs) {
    const text = await read(`e2e/${file}`);
    expect(fixtureImportProblem(file, text)).toBeNull();
    for (const match of text.matchAll(/^import\s+([^;]*?)\s+from\s+"@playwright\/test";/gmu)) {
      const clause = match[1] ?? "";
      if (clause.startsWith("type ")) continue;
      // A namespace or default import could reach `test` without naming it.
      expect(clause.startsWith("{"), `${file}: ${clause}`).toBe(true);
      const names = clause
        .replaceAll(/^\{|\}$/gu, "")
        .split(",")
        .map((name) => name.trim())
        .filter((name) => name !== "" && !name.startsWith("type "));
      expect(
        names.filter((name) => /^test\b/u.test(name)),
        `${file} imports test from @playwright/test`,
      ).toEqual([]);
    }
  }
});

test("planning#290 spec files are found in nested folders of e2e/", async () => {
  const dir = await mkdtemp(join(tmpdir(), "metro-e2e-specs-"));
  try {
    await mkdir(join(dir, "journeys", "deep"), { recursive: true });
    for (const file of ["top.e2e.ts", "journeys/deep/low.e2e.ts", "journeys/helper.ts"])
      await writeFile(join(dir, file), "");
    expect(new Set(await specFiles(dir))).toEqual(
      new Set(["journeys/deep/low.e2e.ts", "top.e2e.ts"]),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

const FIXTURES = 'import { expect, test } from "./fixtures";\n';
test.each([
  ["a.e2e.ts", FIXTURES, true],
  ["sub/b.e2e.ts", 'import {\n  expect,\n  test,\n} from "../fixtures";', true],
  ["a.e2e.ts", `${FIXTURES}import { type test } from "./helper";`, true],
  // A helper re-exporting @playwright/test would skip the auto guard.
  ["a.e2e.ts", 'import { expect, test } from "./helper";', false],
  ["a.e2e.ts", 'import { expect } from "./fixtures";', false],
  ["a.e2e.ts", 'import { type test } from "./fixtures";', false],
  ["a.e2e.ts", `${FIXTURES}import { test as t } from "./helper";`, false],
  ["a.e2e.ts", `${FIXTURES}import { test } from "./helper";`, false],
  // A nested spec's ./fixtures is a sibling file, not e2e/fixtures.ts.
  ["sub/b.e2e.ts", 'import { test } from "./fixtures";', false],
])("planning#290 fixture import check: %s %j accepted %p", (spec, text, accepted) => {
  expect(fixtureImportProblem(spec, text) === null).toBe(accepted);
});
