import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import rootConfig from "../../vitest.config";
import { cleanGitEnv } from "../lib/git-env";
import { isRecord } from "../lib/guards";
import { createLinkedProject, removeLinkedProject } from "../lib/linked-project";

// METRO-176 (ADR-0016 stage 4, narrowed): packages/core and packages/contracts run on Vitest in node projects.
// ADR-0033: they (and apps/api) keep a per-file istanbul gate of 100 percent statements, lines, functions and
// branches; every other file, apps/web included, has a per-file floor of 80 percent lines and functions. Bun cannot
// measure branches (see coverage.test.ts), so these tests prove the Vitest gate itself on fixtures run with the real
// root config: an untested branch fails under packages/core and passes under apps/web, and a function floor breach fails.

const VITEST = resolve("node_modules/vitest/vitest.mjs");
const ROOT_CONFIG = resolve("vitest.config.ts").replaceAll("\\", "/");
const coverage = rootConfig.test?.coverage;

/** The `test` options of an inline project of the root config, by name. */
function inlineProject(name: string): Record<string, unknown> | undefined {
  for (const project of rootConfig.test?.projects ?? [])
    if (isRecord(project) && isRecord(project["test"]) && project["test"]["name"] === name)
      return project["test"];
  return undefined;
}

for (const name of ["core", "contracts"]) {
  test(`METRO-176 the ${name} project is a node project that spreads the shared options`, () => {
    expect(inlineProject(name)).toMatchObject({
      root: `packages/${name}`,
      environment: "node",
      sequence: { shuffle: true },
    });
  });
}

test("METRO-176 the root Vitest config measures package sources and skips their tests", () => {
  expect(coverage?.provider).toBe("istanbul");
  expect(coverage?.include).toEqual([
    "apps/api/src/**/*.{ts,tsx}",
    "apps/web/src/**/*.{ts,tsx}",
    "packages/*/src/**/*.{ts,tsx}",
  ]);
  expect(coverage?.exclude).toContain("{apps,packages}/*/src/**/*.test.{ts,tsx}");
});

test("ADR-0033 core and contracts keep 100 percent per file on all four measures; the rest has an 80 percent floor", () => {
  const full = { perFile: true, statements: 100, lines: 100, functions: 100, branches: 100 };
  expect(coverage?.thresholds).toEqual({
    perFile: true,
    lines: 80,
    functions: 80,
    "packages/{core,contracts}/src/**": full,
    "apps/api/src/**": full,
  });
});

test("METRO-176 every package test file imports its API from vitest, never bun:test or a Bun global", async () => {
  for (const name of ["core", "contracts"]) {
    const directory = resolve("packages", name, "src");
    const files = (await readdir(directory, { recursive: true })).filter((file) =>
      file.endsWith(".test.ts"),
    );
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const source = await readFile(join(directory, file), "utf8");
      expect(source, `${name}/${file}`).toMatch(/from "vitest"/u);
      expect(source, `${name}/${file}`).not.toMatch(/bun:test|\bjest\./u);
    }
  }
});

/** A source with one branch (`flag ? 1 : 2`) and a test that takes only the first arm when `both` is false. */
const branchy = (both: boolean) => ({
  source: "export function pick(flag: boolean): number {\n  return flag ? 1 : 2;\n}\n",
  test: `import { expect, test } from "vitest";\nimport { pick } from "./subject.ts";\n\ntest("picks", () => {\n  expect(pick(true)).toBe(1);\n${both ? "  expect(pick(false)).toBe(2);\n" : ""}});\n`,
});

/** Five functions, three of them called: 60 percent of functions and lines, no branch. */
const fiveFunctions = {
  source: [0, 1, 2, 3, 4]
    .map((n) => `export function f${n}(): number {\n  return ${n};\n}\n`)
    .join(""),
  test: `import { expect, test } from "vitest";\nimport { f0, f1, f2 } from "./subject.ts";\n\ntest("calls three", () => {\n  expect(f0() + f1() + f2()).toBe(3);\n});\n`,
};

/**
 * Runs Vitest in a throwaway project in the OS temp directory that takes its test options from the real core project
 * and its coverage options (provider, reporters, exclude, thresholds) from the real root config. Only `root`
 * and the file lists are replaced, so changing either real config changes what this fixture proves. With `orphan`,
 * a second source that no test loads is written beside the subject and the real `coverage.include` is kept.
 */
async function runFixture(
  folder: string,
  fixture: { source: string; test: string },
  orphan?: string,
) {
  // The junction lets `vitest/config` and the coverage provider resolve (planning#228).
  const root = await createLinkedProject("metro-vitest-coverage-");
  try {
    await mkdir(join(root, folder), { recursive: true });
    await writeFile(join(root, folder, "subject.ts"), fixture.source);
    await writeFile(join(root, folder, "subject.test.ts"), fixture.test);
    if (orphan !== undefined) await writeFile(join(root, folder, "orphan.ts"), orphan);
    const fixtureRoot = root.replaceAll("\\", "/");
    await writeFile(
      join(root, "vitest.config.ts"),
      `import { defineConfig } from "vitest/config";\n\nimport real from "${ROOT_CONFIG}";\n\n` +
        `const core = real.test.projects.find((project) => project.test?.name === "core");\n\n` +
        `export default defineConfig({\n  test: {\n    ...core.test,\n    root: "${fixtureRoot}",\n    include: ["**/subject.test.ts"],\n` +
        `    coverage: { ...real.test.coverage, ${orphan === undefined ? 'include: ["**/subject.ts"], ' : ""}reportsDirectory: "${fixtureRoot}/coverage" },\n  },\n});\n`,
    );
    const result = Bun.spawnSync(["node", VITEST, "run", "--coverage"], {
      cwd: root,
      env: cleanGitEnv(),
      stdout: "pipe",
      stderr: "pipe",
    });
    return {
      exitCode: result.exitCode,
      output: result.stdout.toString() + result.stderr.toString(),
    };
  } finally {
    await removeLinkedProject(root);
  }
}

test("ADR-0033 an untested branch under packages/core fails the 100 percent gate and names the branches", async () => {
  const result = await runFixture("packages/core/src", branchy(false));
  expect(result.exitCode).not.toBe(0);
  expect(result.output).toMatch(
    /Coverage for branches \(50%\) does not meet .*threshold \(100%\)/u,
  );
  expect(result.output).toMatch(/1 passed/u);
}, 120000);

test("ADR-0033 the same fixture with both branches tested passes the gate", async () => {
  const result = await runFixture("packages/core/src", branchy(true));
  expect(result.output).not.toMatch(/does not meet/u);
  expect(result.exitCode).toBe(0);
}, 120000);

test("ADR-0033 the untested branch passes under apps/web, which has only the floor", async () => {
  const result = await runFixture("apps/web/src", branchy(false));
  expect(result.output).not.toMatch(/does not meet/u);
  expect(result.exitCode).toBe(0);
}, 120000);

test("ADR-0033 a web file below the 80 percent function floor fails", async () => {
  const result = await runFixture("apps/web/src", fiveFunctions);
  expect(result.exitCode).not.toBe(0);
  expect(result.output).toMatch(
    /Coverage for functions \(60%\) does not meet .*threshold \(80%\)/u,
  );
  expect(result.output).toMatch(/1 passed/u);
}, 120000);

// planning#221: replaces scripts/gates/coverage-scope.ts. `coverage.include` makes Vitest report a matching file that
// no test loads (at 0 percent), so the per-file floor fails it instead of the file going unmeasured.
test("planning#221 a web source file that no test loads fails the per-file floor", async () => {
  const result = await runFixture(
    "apps/web/src",
    branchy(true),
    "export function lonely(): number {\n  return 1;\n}\n",
  );
  expect(result.exitCode).not.toBe(0);
  expect(result.output).toMatch(
    /Coverage for functions \(0%\) does not meet .*threshold \(80%\) for \S*orphan\.ts/u,
  );
}, 120000);
