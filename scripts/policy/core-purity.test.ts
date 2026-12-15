import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { isRecord } from "../lib/guards";
import { createLinkedProject, removeLinkedProject } from "../lib/linked-project";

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
    const root = await createLinkedProject("metro-core-purity-");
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
      await removeLinkedProject(root);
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

// planning#221 (moved from scripts/gates/boundaries.ts): dependency-cruiser (core-imports-only-core) rejects core's
// literal imports. A computed specifier hides the edge from it, so lint rejects one: oxlint `import/no-dynamic-require`
// with `esmodule: true` "also check[s] import() expressions for dynamic module specifiers"
// (https://oxc.rs/docs/guide/usage/linter/rules/import/no-dynamic-require, Context7 /websites/oxc_rs_guide_usage).
for (const source of [
  'const name = "hono";\nexport const load = () => import(name);\n',
  'declare const require: (id: string) => unknown;\nconst name = "hono";\nexport const mod = require(name);\n',
]) {
  test(`planning#221 lint rejects a computed module reference in core: ${source.split("\n").at(-2) ?? ""}`, async () => {
    const result = await lintFixture(source, "packages/core/src/computed.ts");
    expect(result.output).toContain("no-dynamic-require");
    expect(result.exitCode).not.toBe(0);
  }, 30000);
}

test("planning#221 control: a literal dynamic import in core passes lint", async () => {
  const result = await lintFixture(
    'export const load = () => import("./x.ts");\n',
    "packages/core/src/literal.ts",
  );
  expect(result.output).not.toContain("no-dynamic-require");
  expect(result.exitCode).toBe(0);
}, 30000);

// Two facts about core that are not imports: its manifest declares no dependency and its source holds no symlink.
const SECTIONS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];

/** Problems in the core package at `root` (a directory holding package.json and src/). */
async function coreProblems(root: string): Promise<string[]> {
  const manifest: unknown = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  if (!isRecord(manifest)) return ["package.json: expected an object"];
  const problems = SECTIONS.filter((section) => manifest[section] !== undefined).map(
    (section) => `declares ${section}`,
  );
  for (const entry of await readdir(join(root, "src"), { recursive: true, withFileTypes: true }))
    if (entry.isSymbolicLink()) problems.push(`symlink ${join(entry.parentPath, entry.name)}`);
  return problems;
}

test("planning#221 the real core declares no dependency and holds no symlink", async () => {
  expect(await coreProblems(resolve("packages/core"))).toEqual([]);
});

/**
 * A temporary copy of the real core package, so a planted violation never touches the repository. It lives
 * in the OS temp directory: editors scan the workspace and hold handles on new folders (planning#228).
 */
async function withCoreCopy(run: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "metro-core-copy-"));
  try {
    await cp(resolve("packages/core"), root, { recursive: true });
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

for (const section of SECTIONS) {
  test(`planning#221 a planted ${section} entry in core's manifest is reported`, async () => {
    await withCoreCopy(async (root) => {
      const manifest: unknown = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
      if (!isRecord(manifest)) throw new Error("package.json: expected an object");
      await writeFile(
        join(root, "package.json"),
        JSON.stringify({ ...manifest, [section]: { hono: "4.13.14" } }),
      );
      expect(await coreProblems(root)).toEqual([`declares ${section}`]);
    });
  });
}

test("planning#221 a planted symlink in core source is reported", async () => {
  await withCoreCopy(async (root) => {
    const outside = await mkdtemp(join(tmpdir(), "metro-core-outside-"));
    try {
      await symlink(outside, join(root, "src", "geo", "link"), "junction");
      expect(await coreProblems(root)).toEqual([`symlink ${join(root, "src", "geo", "link")}`]);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});
