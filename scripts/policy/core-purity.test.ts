import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { isRecord } from "../lib/guards";

// METRO-215: packages/core stays pure TypeScript a native app can reuse. A planted browser global or DOM type in core
// must fail the typecheck (neither core's source project nor the package test project has the DOM lib) and the lint
// (no-restricted-globals scoped to packages/core/src, tests included).

/** Banned by name in lint. `globalThis` is declared by every lib, so only lint can reject it (it reaches `window`). */
const GLOBALS = [
  "window",
  "document",
  "navigator",
  "localStorage",
  "sessionStorage",
  "fetch",
  "location",
  "self",
  "globalThis",
] as const;

/** One planted use per banned global; each is a value read, so it needs the global to exist. */
const VIOLATION = `${GLOBALS.map((name) => `export const use_${name} = typeof ${name};`).join("\n")}\nexport const element = globalThis.window;\n`;

/** DOM names only: a type from the DOM lib, and each global the DOM lib declares. */
const DOM_VIOLATION = `${GLOBALS.filter((name) => name !== "globalThis")
  .map((name) => `export const use_${name} = typeof ${name};`)
  .join("\n")}\nexport type Node = HTMLElement;\n`;

const TSC_TIMEOUT_MS = 60_000;
jest.setTimeout(TSC_TIMEOUT_MS);

// Both projects a core file is checked in: the source project, and the package test project that checks core tests.
for (const [project, file] of [
  ["packages/core/tsconfig.json", "violation.ts"],
  ["tsconfig.package-test.json", "violation.test.ts"],
] as const) {
  test(`METRO-215 ${project} rejects every planted DOM global and type`, async () => {
    await mkdir(resolve(".local"), { recursive: true });
    const root = await mkdtemp(resolve(".local/core-purity-"));
    try {
      await writeFile(join(root, file), DOM_VIOLATION);
      await writeFile(
        join(root, "tsconfig.json"),
        JSON.stringify({ extends: resolve(project), include: [`./${file}`], exclude: [] }),
      );
      const result = Bun.spawnSync(
        ["bun", "run", "tsc", "-p", join(root, "tsconfig.json"), "--pretty", "false"],
        { stdout: "pipe", stderr: "pipe", timeout: TSC_TIMEOUT_MS - 5000, killSignal: "SIGKILL" },
      );
      const output = result.stdout.toString() + result.stderr.toString();
      expect(result.exitCode).not.toBe(0);
      for (const name of [...GLOBALS.filter((n) => n !== "globalThis"), "HTMLElement"])
        expect(output, name).toMatch(new RegExp(`TS\\d+: .*'${name}'`, "u"));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
}

/** The repository's oxlint config, copied beside a fixture at `file` so its path-scoped overrides apply. */
async function lintFixture(
  source: string,
  file: string,
): Promise<{ exitCode: number; output: string }> {
  const root = await mkdtemp(join(tmpdir(), "metro-core-purity-"));
  try {
    const parsed: unknown = Bun.JSON5.parse(await readFile(resolve(".oxlintrc.json"), "utf8"));
    if (!isRecord(parsed)) throw new Error(".oxlintrc.json: expected an object");
    const { $schema: _schema, options: _options, ...config } = parsed;
    await writeFile(join(root, ".oxlintrc.json"), JSON.stringify(config));
    await mkdir(dirname(join(root, file)), { recursive: true });
    await writeFile(join(root, file), source);
    const result = Bun.spawnSync(
      [
        "node",
        resolve("node_modules/oxlint/bin/oxlint"),
        "-c",
        join(root, ".oxlintrc.json"),
        "--deny-warnings",
        root,
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    return {
      exitCode: result.exitCode ?? -1,
      output: result.stdout.toString() + result.stderr.toString(),
    };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("METRO-215 lint rejects every planted browser global in core source", async () => {
  const result = await lintFixture(VIOLATION, "packages/core/src/violation.ts");
  expect(result.exitCode).not.toBe(0);
  expect(result.output).toContain("no-restricted-globals");
  for (const name of GLOBALS) expect(result.output, name).toContain(`'${name}'`);
}, 30000);

test("METRO-215 core tests may not use a browser global either", async () => {
  const result = await lintFixture(VIOLATION, "packages/core/src/violation.test.ts");
  expect(result.output).toContain("no-restricted-globals");
  expect(result.exitCode).not.toBe(0);
}, 30000);

test("METRO-215 control: the same globals pass lint outside core (the web app is the browser)", async () => {
  const result = await lintFixture(VIOLATION, "apps/web/src/violation.ts");
  expect(result.output).not.toContain("no-restricted-globals");
}, 30000);

test("METRO-215 control: pure core source passes lint", async () => {
  const result = await lintFixture(
    "export const sum = (a: number, b: number): number => a + b;\n",
    "packages/core/src/pure.ts",
  );
  expect(result.output).not.toContain("no-restricted-globals");
  expect(result.exitCode).toBe(0);
}, 30000);

// planning#221 (moved from scripts/gates/boundaries.ts): dependency-cruiser (core-imports-only-core) and lint
// (import/no-dynamic-require) reject core's imports; these two facts are not imports, so they are checked here.
test("planning#221 core declares no dependency of any kind", async () => {
  const manifest: unknown = JSON.parse(
    await readFile(resolve("packages/core/package.json"), "utf8"),
  );
  if (!isRecord(manifest)) throw new Error("packages/core/package.json: expected an object");
  for (const section of [
    "dependencies",
    "devDependencies",
    "peerDependencies",
    "optionalDependencies",
  ])
    expect(manifest[section], section).toBeUndefined();
});

test("planning#221 core source holds no symlink, which could pull files from outside core", async () => {
  const entries = await readdir(resolve("packages/core/src"), {
    recursive: true,
    withFileTypes: true,
  });
  expect(
    entries
      .filter((entry) => entry.isSymbolicLink())
      .map((entry) => join(entry.parentPath, entry.name)),
  ).toEqual([]);
});
