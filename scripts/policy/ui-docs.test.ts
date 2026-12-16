import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix, resolve } from "node:path";

const root = resolve(import.meta.dir, "..", "..");
const read = (file: string) => readFile(join(root, file), "utf8");

/** Every file ending in `suffix` under `dir`, at any depth, as a forward-slash path relative to `dir`. */
const e2eFiles = async (dir: string, suffix: string) =>
  (await readdir(dir, { recursive: true }))
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(suffix));

const specFiles = (dir: string) => e2eFiles(dir, ".e2e.ts");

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

test("METRO-41 the axe fixture keeps every WCAG 2.2 AA tag", async () => {
  const fixtures = await read("e2e/fixtures.ts");
  const list = /AXE_TAGS = \[([^\]]*)\]/u.exec(fixtures)?.[1] ?? "";
  expect(list.match(/"[^"]+"/gu)).toEqual([
    '"wcag2a"',
    '"wcag2aa"',
    '"wcag21a"',
    '"wcag21aa"',
    '"wcag22aa"',
    '"best-practice"',
  ]);
});

test("METRO-41 every axe scan goes through axeBuilder, which applies AXE_TAGS", async () => {
  const fixtures = await read("e2e/fixtures.ts");
  expect(fixtures).toMatch(/new AxeBuilder\(\{ page \}\)\.withTags\(\[\.\.\.AXE_TAGS\]\)/u);
  expect(fixtures.match(/new AxeBuilder\(/gu)).toHaveLength(1);
  expect(fixtures).toMatch(/await axeBuilder\(page\)\.analyze\(\)/u);
  for (const file of await e2eFiles(join(root, "e2e"), ".ts")) {
    if (file === "fixtures.ts") continue;
    expect(await read(`e2e/${file}`), file).not.toContain("new AxeBuilder(");
  }
});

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

describe("planning#290 the fixture-import check", () => {
  test("lists specs in nested folders of e2e/", async () => {
    const dir = await mkdtemp(join(tmpdir(), "metro-e2e-specs-"));
    try {
      await mkdir(join(dir, "journeys", "deep"), { recursive: true });
      await Promise.all(
        ["top.e2e.ts", "journeys/mid.e2e.ts", "journeys/deep/low.e2e.ts", "journeys/helper.ts"].map(
          (file) => writeFile(join(dir, file), ""),
        ),
      );
      const specs = await specFiles(dir);
      specs.sort((a, b) => a.localeCompare(b));
      expect(specs).toEqual(["journeys/deep/low.e2e.ts", "journeys/mid.e2e.ts", "top.e2e.ts"]);
      const helpers = await e2eFiles(dir, ".ts");
      helpers.sort((a, b) => a.localeCompare(b));
      expect(helpers).toEqual([
        "journeys/deep/low.e2e.ts",
        "journeys/helper.ts",
        "journeys/mid.e2e.ts",
        "top.e2e.ts",
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("accepts test from ./fixtures at the top and ../fixtures one folder down, single or multiline", () => {
    expect(
      fixtureImportProblem("a.e2e.ts", 'import { expect, test } from "./fixtures";'),
    ).toBeNull();
    expect(
      fixtureImportProblem("sub/b.e2e.ts", 'import {\n  expect,\n  test,\n} from "../fixtures";'),
    ).toBeNull();
  });

  test("rejects a spec that takes test from a helper re-exporting @playwright/test", () => {
    expect(fixtureImportProblem("a.e2e.ts", 'import { expect, test } from "./helper";')).toBeTypeOf(
      "string",
    );
  });

  test("rejects a spec that imports only other names from ./fixtures", () => {
    expect(fixtureImportProblem("a.e2e.ts", 'import { expect } from "./fixtures";')).toBeTypeOf(
      "string",
    );
    expect(fixtureImportProblem("a.e2e.ts", 'import { type test } from "./fixtures";')).toBeTypeOf(
      "string",
    );
  });

  test("rejects a second test, aliased or not, from a relative module other than e2e/fixtures.ts", () => {
    const fixtures = 'import { expect, test } from "./fixtures";\n';
    expect(
      fixtureImportProblem("a.e2e.ts", `${fixtures}import { test as t } from "./helper";`),
    ).toBeTypeOf("string");
    expect(
      fixtureImportProblem("a.e2e.ts", `${fixtures}import { test } from "./helper";`),
    ).toBeTypeOf("string");
    expect(
      fixtureImportProblem("a.e2e.ts", `${fixtures}import { type test } from "./helper";`),
    ).toBeNull();
  });

  test("rejects a nested spec whose ./fixtures is a sibling file, not e2e/fixtures.ts", () => {
    expect(fixtureImportProblem("sub/b.e2e.ts", 'import { test } from "./fixtures";')).toBeTypeOf(
      "string",
    );
  });
});
