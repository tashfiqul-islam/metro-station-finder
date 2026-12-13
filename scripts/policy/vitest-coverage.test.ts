import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import rootConfig from "../../vitest.config";
import { cleanGitEnv } from "../lib/git-env";
import { isRecord } from "../lib/guards";

// METRO-176 (ADR-0016 stage 4, narrowed): packages/core and packages/contracts run on Vitest in node projects
// under the same per-file istanbul gate as the apps: 100 percent statements, lines, functions and branches.
// Bun cannot measure branches (see coverage.test.ts), so these tests prove the Vitest gate itself: the real
// root config lists the package projects and sources, and a source file with an untested branch fails it.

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
  expect(coverage?.include).toContain("packages/*/src/**/*.ts");
  expect(coverage?.exclude).toContain("{apps,packages}/*/src/**/*.test.{ts,tsx}");
});

test("METRO-176 the gate is 100 percent per file on branches as well as statements, lines and functions", () => {
  expect(coverage?.thresholds).toEqual({
    perFile: true,
    statements: 100,
    lines: 100,
    functions: 100,
    branches: 100,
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
const subject = "export function pick(flag: boolean): number {\n  return flag ? 1 : 2;\n}\n";
const subjectTest = (both: boolean) =>
  `import { expect, test } from "vitest";\nimport { pick } from "./subject.ts";\n\ntest("picks", () => {\n  expect(pick(true)).toBe(1);\n${both ? "  expect(pick(false)).toBe(2);\n" : ""}});\n`;

/**
 * Runs Vitest in a throwaway project under `.local/` that takes its test options from the real core project
 * and its coverage options (provider, reporters, exclude, thresholds) from the real root config. Only `root`
 * and the file lists are replaced, so changing either real config changes what this fixture proves.
 */
async function runFixture(both: boolean) {
  await mkdir(".local", { recursive: true });
  const root = await mkdtemp(resolve(".local/vitest-coverage-"));
  try {
    await writeFile(join(root, "subject.ts"), subject);
    await writeFile(join(root, "subject.test.ts"), subjectTest(both));
    const fixtureRoot = root.replaceAll("\\", "/");
    await writeFile(
      join(root, "vitest.config.ts"),
      `import { defineConfig } from "vitest/config";\n\nimport real from "${ROOT_CONFIG}";\n\n` +
        `const core = real.test.projects.find((project) => project.test?.name === "core");\n\n` +
        `export default defineConfig({\n  test: {\n    ...core.test,\n    root: "${fixtureRoot}",\n    include: ["subject.test.ts"],\n` +
        `    coverage: { ...real.test.coverage, include: ["subject.ts"], reportsDirectory: "${fixtureRoot}/coverage" },\n  },\n});\n`,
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
    await rm(root, { recursive: true, force: true });
  }
}

test("METRO-176 a fixture with an untested branch fails the gate and names the branches", async () => {
  const result = await runFixture(false);
  expect(result.exitCode).not.toBe(0);
  expect(result.output).toMatch(
    /Coverage for branches \(50%\) does not meet .*threshold \(100%\)/u,
  );
  expect(result.output).toMatch(/Tests\s+1 passed/u);
}, 120000);

test("METRO-176 the same fixture with both branches tested passes the gate", async () => {
  const result = await runFixture(true);
  expect(result.output).not.toMatch(/does not meet/u);
  expect(result.exitCode).toBe(0);
}, 120000);
