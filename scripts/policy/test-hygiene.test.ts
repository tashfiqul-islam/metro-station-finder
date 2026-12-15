import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { isRecord } from "../lib/guards";

// METRO-50: the test-hygiene lint rules must reject tests that run code without proving anything.
// Each fixture is a test file linted with the repository's real `.oxlintrc.json`, copied next to it so the
// `**/*.test.ts` override applies. These rules are not type-aware, so the fixture needs no tsconfig.
// Oxlint's jest rules cannot see `bun:test` imports, so fixtures use Bun's injected globals like the real tests.

const OXLINT = resolve("node_modules/oxlint/bin/oxlint");

/** Oxlint prints a summary on some platforms (Linux CI) and nothing on others when clean; drop it so a clean run is "". */
function withoutSummary(output: string): string {
  return output
    .split(/\r?\n/u)
    .filter((line) => !/^(Found \d+ warnings? and \d+ errors?\.|Finished in )/u.test(line))
    .join("\n")
    .trim();
}

async function lintFixture(
  source: string,
  file = "fixture.test.ts",
): Promise<{ exitCode: number; output: string }> {
  const root = await mkdtemp(join(tmpdir(), "metro-hygiene-"));
  try {
    const parsed: unknown = Bun.JSON5.parse(await readFile(resolve(".oxlintrc.json"), "utf8"));
    if (!isRecord(parsed)) throw new Error(".oxlintrc.json: expected an object");
    const { $schema: _schema, options: _options, ...config } = parsed;
    await writeFile(join(root, ".oxlintrc.json"), JSON.stringify(config));
    await mkdir(dirname(join(root, file)), { recursive: true });
    await writeFile(join(root, file), source);
    const result = Bun.spawnSync(
      ["node", OXLINT, "-c", join(root, ".oxlintrc.json"), "--deny-warnings", root],
      { stdout: "pipe", stderr: "pipe" },
    );
    return {
      exitCode: result.exitCode ?? -1,
      output: withoutSummary(result.stdout.toString() + result.stderr.toString()),
    };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const VITEST_IMPORT = `import { expect, test } from "vitest";\n\ntest("imported", () => {\n  expect(1).toBe(1);\n});\n`;

/** [title, source, file]: fixtures the hygiene rules must accept (the controls for every rejection below). */
const ACCEPTED: readonly (readonly [title: string, source: string, file: string])[] = [
  [
    "METRO-50 control: a test with an assertion",
    `test("adds", () => {\n  expect(1 + 1).toBe(2);\n});\n`,
    "fixture.test.ts",
  ],
  [
    "METRO-50 the project's expectRejection helper counts as an assertion",
    `import { expectRejection } from "./test-support";\n\ntest("rejects", async () => {\n  await expectRejection(Promise.reject(new Error("x")));\n});\n`,
    "fixture.test.ts",
  ],
  [
    "METRO-50 expect with a custom failure message (Bun's second argument)",
    `test("named", () => {\n  expect(1, "one").toBe(1);\n});\n`,
    "fixture.test.ts",
  ],
  [
    "METRO-77 the expectRejection helper counts as an assertion in a Vitest file",
    `import { test } from "vitest";\n\nimport { expectRejection } from "./test-support";\n\ntest("rejects", async () => {\n  await expectRejection(Promise.reject(new Error("x")));\n});\n`,
    "fixture.test.ts",
  ],
  [
    "METRO-80 a Bun-owned file naming vitest in a string without importing it",
    `test("names it", () => {\n  expect('import { test } from "vitest";').toContain("vitest");\n});\n`,
    "scripts/fixture.test.ts",
  ],
  // METRO-80: the Vitest-owned directories may import vitest.
  ...[
    "apps/api/src/fixture.test.ts",
    "apps/web/src/fixture.test.ts",
    "packages/core/src/fixture.test.ts",
    "packages/contracts/src/fixture.test.ts",
  ].map((file) => [`METRO-80 an import from vitest in ${file}`, VITEST_IMPORT, file] as const),
  [
    "METRO-189 expect with a failure message under the vitest plugin",
    `import { expect, test } from "vitest";\n\ntest("named", () => {\n  const label = "one";\n  expect(1, label).toBe(1);\n});\n`,
    "apps/web/src/fixture.test.ts",
  ],
];

for (const [title, source, file] of ACCEPTED)
  test(`${title} passes the hygiene rules`, async () => {
    const result = await lintFixture(source, file);
    expect(result.output).toBe("");
    expect(result.exitCode).toBe(0);
  }, 30000);

const REJECTED: readonly (readonly [rule: string, source: string])[] = [
  ["expect-expect", `test("runs code", () => {\n  void (1 + 1);\n});\n`],
  [
    "no-conditional-expect",
    `test("maybe", () => {\n  const ok = Math.random() > 2;\n  if (ok) expect(ok).toBe(true);\n  expect(1).toBe(1);\n});\n`,
  ],
  ["no-standalone-expect", `expect(1).toBe(1);\n\ntest("x", () => {\n  expect(1).toBe(1);\n});\n`],
  ["valid-title", `test("", () => {\n  expect(1).toBe(1);\n});\n`],
  [
    "no-commented-out-tests",
    `// test("old", () => {\n//   expect(1).toBe(1);\n// });\n\ntest("kept", () => {\n  expect(1).toBe(1);\n});\n`,
  ],
  [
    "valid-describe-callback",
    `describe("suite", async () => {\n  test("inner", () => {\n    expect(1).toBe(1);\n  });\n});\n`,
  ],
  ["no-export", `export const shared = 1;\n\ntest("x", () => {\n  expect(shared).toBe(1);\n});\n`],
  [
    "no-duplicate-hooks",
    `describe("suite", () => {\n  beforeEach(() => {});\n  beforeEach(() => {});\n\n  test("x", () => {\n    expect(1).toBe(1);\n  });\n});\n`,
  ],
  [
    "no-unneeded-async-expect-function",
    `test("wrapped", async () => {\n  await expect(async () => {\n    await Promise.reject(new Error("x"));\n  }).rejects.toThrow("x");\n});\n`,
  ],
  [
    "no-alias-methods",
    `test("alias", () => {\n  expect(() => {\n    throw new Error("x");\n  }).toThrowError("x");\n});\n`,
  ],
  [
    "valid-expect-in-promise",
    `test("floating", () => {\n  Promise.resolve(1).then((value) => {\n    expect(value).toBe(1);\n  });\n});\n`,
  ],
  [
    "no-identical-title",
    `test("same", () => {\n  expect(1).toBe(1);\n});\n\ntest("same", () => {\n  expect(2).toBe(2);\n});\n`,
  ],
  ["valid-expect", `test("no matcher", () => {\n  expect(1);\n});\n`],
  [
    "require-to-throw-message",
    `test("any error", () => {\n  expect(() => JSON.parse("{")).toThrow();\n});\n`,
  ],
  ["no-focused-tests", `test.only("alone", () => {\n  expect(1).toBe(1);\n});\n`],
  ["no-disabled-tests", `test.skip("never runs", () => {\n  expect(1).toBe(1);\n});\n`],
  ["no-test-prefixes", `xtest("never runs", () => {\n  expect(1).toBe(1);\n});\n`],
  ["no-done-callback", `test("callback", (done) => {\n  expect(1).toBe(1);\n  done();\n});\n`],
  [
    "prefer-called-with",
    `test("spied", () => {\n  const spy = jest.spyOn(Math, "random");\n  Math.random();\n  expect(spy).toHaveBeenCalled();\n});\n`,
  ],
  [
    "no-restricted-imports",
    `import { expect, test } from "bun:test";\n\ntest("imported", () => {\n  expect(1).toBe(1);\n});\n`,
  ],
];

for (const [rule, source] of REJECTED)
  test(`METRO-50 ${rule} rejects a fixture that proves nothing or hides a test`, async () => {
    const result = await lintFixture(source);
    expect(result.output).toContain(`(${rule})`);
    expect(result.exitCode).not.toBe(0);
  }, 30000);

// METRO-77 / ADR-0016: Vitest test files import their API from "vitest", which the jest rules do see (the
// spike measured this on Oxlint 1.90.0), so every rule above must reject the same weak test written for
// Vitest. Each Bun fixture is rewritten: `vi` replaces `jest` and the used helpers are imported from
// "vitest". The `bun:test` import ban has no Vitest twin; it stays proven above.
const VITEST_HELPERS = ["describe", "beforeEach", "expect", "test", "vi"] as const;

function asVitestFixture(source: string): string {
  const body = source.replaceAll("jest.", "vi.");
  const used = VITEST_HELPERS.filter((name) => new RegExp(`\\b${name}\\b`, "u").test(body));
  return `import { ${used.join(", ")} } from "vitest";\n${body}`;
}

const VITEST_REJECTED = REJECTED.filter(([rule]) => rule !== "no-restricted-imports");

for (const [rule, source] of VITEST_REJECTED)
  test(`METRO-77 ${rule} rejects the same weak test in a file importing vitest`, async () => {
    const fixture = asVitestFixture(source);
    expect(fixture).toContain('from "vitest"');
    expect(fixture).not.toContain("bun:test");
    const result = await lintFixture(fixture);
    expect(result.output).toContain(`(${rule})`);
    expect(result.exitCode).not.toBe(0);
  }, 30000);

// METRO-176: the package tests moved to Vitest, so the bun:test ban and the jest/* rules must still reach them.
test("METRO-176 a weak Vitest test in a package is caught", async () => {
  const weak = await lintFixture(
    `import { test } from "vitest";\n\ntest("asserts nothing", () => {\n  void (1 + 1);\n});\n`,
    "packages/core/src/fixture.test.ts",
  );
  expect(weak.output).toContain("(expect-expect)");
  expect(weak.exitCode).not.toBe(0);
}, 30000);

// METRO-176 review: the dependency-cruiser layer rules do not see test-runner imports (a contracts production file that
// imports vitest passes `imports:check`), so lint is the gate that keeps the runner out of package and app production
// code. Test files and the apps' vitest.config.ts files (outside src/) may import it.
// METRO-80: scripts/ still runs on `bun test`, where an import from "vitest" (or "@vitest/*") fails confusingly
// at load time. That override (VITEST_IMPORT_BAN_DIRECTORIES in .oxlintrc.json) lists scripts/ only: the test files of
// apps/api, apps/web and (METRO-176) packages/ run on Vitest. Their production code is banned from the runner by the
// separate `apps/**/src/**` and `packages/**/src/**` override (METRO-176). Shrink the scripts list when scripts moves.
const PRODUCTION_VITEST = `import { expect } from "vitest";\n\nexport const check = expect;\n`;
const RESTRICTED: readonly (readonly [title: string, source: string, file: string])[] = [
  ...[
    "packages/contracts/src/x.ts",
    "packages/core/src/x.ts",
    "apps/api/src/x.ts",
    "apps/web/src/x.ts",
    "apps/web/src/x.tsx",
  ].map(
    (file) =>
      [
        `METRO-176 a production file under ${file} importing vitest`,
        PRODUCTION_VITEST,
        file,
      ] as const,
  ),
  [
    "METRO-176 a production file importing a vitest subpath",
    `import { defineConfig } from "vitest/config";\n\nexport const check = defineConfig;\n`,
    "apps/api/src/x.ts",
  ],
  [
    "METRO-176 a production file importing bun:test",
    `import { expect } from "bun:test";\n\nexport const check = expect;\n`,
    "packages/contracts/src/x.ts",
  ],
  [
    "METRO-176 a package test importing bun:test",
    `import { expect, test } from "bun:test";\n\ntest("imported", () => {\n  expect(1).toBe(1);\n});\n`,
    "packages/core/src/fixture.test.ts",
  ],
  ["METRO-80 an import from vitest in scripts/", VITEST_IMPORT, "scripts/fixture.test.ts"],
  [
    "METRO-80 a subpath import from vitest/config in scripts/",
    `import { defineConfig } from "vitest/config";\n\ntest("imported", () => {\n  expect(defineConfig).toBeDefined();\n});\n`,
    "scripts/fixture.test.ts",
  ],
  [
    "METRO-80 a non-test file under scripts/ importing bun:test (intentional widening)",
    `import { expect } from "bun:test";\n\nexport const check = () => expect(1);\n`,
    "scripts/helper.ts",
  ],
  [
    "METRO-80 an import from @vitest/* in scripts/",
    `import { page } from "@vitest/browser";\n\ntest("imported", () => {\n  expect(page).toBeDefined();\n});\n`,
    "scripts/fixture.test.ts",
  ],
];

for (const [title, source, file] of RESTRICTED)
  test(`${title} is rejected by no-restricted-imports`, async () => {
    const result = await lintFixture(source, file);
    expect(result.output).toContain("(no-restricted-imports)");
    expect(result.exitCode).not.toBe(0);
  }, 30000);

test("METRO-79 every web test file imports its API from vitest, never bun:test or the Bun globals", async () => {
  const dir = resolve("apps/web/src");
  const names = (await readdir(dir)).filter((name) => /\.test\.tsx?$/u.test(name));
  expect(names.length).toBeGreaterThan(0);
  for (const name of names) {
    const source = await readFile(join(dir, name), "utf8");
    expect(source, name).toMatch(/from "vitest"/u);
    expect(source, name).not.toMatch(/bun:test|\bjest\./u);
  }
});

// METRO-189: the oxlint `vitest` plugin runs its correctness rules over the test files of apps/ and packages/ (the
// directories on Vitest). scripts/ stays on `bun test`, where the plugin does not apply. The jest/* rules above keep
// covering every test file; the plugin adds the Vitest-only rules, chiefly typed mocks (`vi.fn<Type>()`).
const VITEST_TEST_FILES = [
  "apps/web/src/fixture.test.ts",
  "apps/web/src/fixture.test.tsx",
  "apps/api/src/fixture.test.ts",
  "packages/core/src/fixture.test.ts",
  "packages/contracts/src/fixture.test.ts",
];

const UNTYPED_MOCK = `import { expect, test, vi } from "vitest";

test("calls the mock", () => {
  const spy = vi.fn();
  spy();
  expect(spy).toHaveBeenCalledWith();
});
`;

for (const file of VITEST_TEST_FILES)
  test(`METRO-189 an untyped vi.fn() is rejected in ${file}`, async () => {
    const result = await lintFixture(UNTYPED_MOCK, file);
    expect(result.output).toContain("vitest(require-mock-type-parameters)");
    expect(result.exitCode).not.toBe(0);
  }, 30000);

test("METRO-189 a mock typed with its real function type passes", async () => {
  const result = await lintFixture(
    UNTYPED_MOCK.replace("vi.fn()", "vi.fn<(name: string) => number>()")
      .replace("spy()", 'spy("a")')
      .replace("toHaveBeenCalledWith()", 'toHaveBeenCalledWith("a")'),
    "apps/web/src/fixture.test.ts",
  );
  expect(result.output).toBe("");
  expect(result.exitCode).toBe(0);
});

test("METRO-189 the plugin does not reach Bun-owned scripts/ tests: the untyped mock flagged above is not flagged there", async () => {
  // The import of "vitest" is itself banned under scripts/, so the run fails; only this rule's id must be absent.
  const bun = await lintFixture(UNTYPED_MOCK, "scripts/fixture.test.ts");
  expect(bun.output).toContain("(no-restricted-imports)");
  expect(bun.output).not.toContain("require-mock-type-parameters");
}, 30000);

/** Every `vitest/*` entry of `rules`, at the top level and in each override, whose severity is not error. */
function vitestRulesNotAtError(config: unknown): string[] {
  const blocks: unknown[] = [config];
  const overrides: unknown = isRecord(config) ? config["overrides"] : undefined;
  const list: unknown[] = Array.isArray(overrides) ? overrides : [];
  blocks.push(...list);
  const weak: string[] = [];
  for (const block of blocks) {
    const rules = isRecord(block) ? block["rules"] : undefined;
    if (!isRecord(rules)) continue;
    for (const [name, entry] of Object.entries(rules)) {
      if (!name.startsWith("vitest/")) continue;
      const severity: unknown = Array.isArray(entry) ? entry[0] : entry;
      if (severity !== "error" && severity !== "deny" && severity !== 2) weak.push(name);
    }
  }
  return weak;
}

test("METRO-189 no vitest/* rule is switched off or downgraded in the oxlint config", async () => {
  const parsed: unknown = Bun.JSON5.parse(await readFile(resolve(".oxlintrc.json"), "utf8"));
  expect(JSON.stringify(parsed)).toContain('"vitest/valid-expect"');
  expect(vitestRulesNotAtError(parsed)).toEqual([]);
});

for (const entry of ["off", 0, "warn", ["warn", {}], [1]])
  test(`METRO-189 the severity walk catches a vitest rule set to ${JSON.stringify(entry)}, at the top level and in an override`, () => {
    expect(vitestRulesNotAtError({ rules: { "vitest/valid-expect": entry } })).toEqual([
      "vitest/valid-expect",
    ]);
    expect(
      vitestRulesNotAtError({ overrides: [{ rules: { "vitest/valid-expect": entry } }] }),
    ).toEqual(["vitest/valid-expect"]);
  });

test("METRO-189 the severity walk accepts error in every form and ignores other plugins", () => {
  for (const entry of ["error", "deny", 2, ["error"], [2, {}], ["error", { maxArgs: 2 }]])
    expect(vitestRulesNotAtError({ rules: { "vitest/valid-expect": entry } })).toEqual([]);
  expect(vitestRulesNotAtError({ rules: { "jest/valid-expect": "off" } })).toEqual([]);
});
