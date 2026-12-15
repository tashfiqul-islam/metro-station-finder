import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { isRecord } from "../lib/guards";

async function config(file: string): Promise<Record<string, unknown>> {
  const parsed: unknown = Bun.JSON5.parse(await readFile(resolve(file), "utf8"));
  if (!isRecord(parsed)) throw new Error(`${file}: expected an object`);
  return parsed;
}

test("oxlint stays type-aware, strict and free of stale disable directives", async () => {
  const lint = await config(".oxlintrc.json");
  const options = lint["options"];
  const categories = lint["categories"];
  expect(isRecord(options) && options["typeAware"]).toBe(true);
  expect(isRecord(options) && options["reportUnusedDisableDirectives"]).toBe("error");
  for (const category of ["correctness", "suspicious", "perf"])
    expect(isRecord(categories) && categories[category]).toBe("error");
  const plugins = lint["plugins"];
  for (const plugin of ["typescript", "unicorn", "oxc", "import", "promise", "react", "jsx-a11y"])
    expect(Array.isArray(plugins) && plugins.includes(plugin)).toBe(true);
  const rules = lint["rules"];
  for (const rule of [
    "typescript/no-floating-promises",
    "typescript/no-misused-promises",
    "typescript/no-explicit-any",
    "typescript/no-unsafe-assignment",
    "eslint/eqeqeq",
  ])
    expect(isRecord(rules) && rules[rule]).toBe("error");
});

test("METRO-50 bun-types (test globals) is pinned to the version @types/bun depends on", async () => {
  const manifest: unknown = JSON.parse(await readFile(resolve("package.json"), "utf8"));
  const dev = isRecord(manifest) ? manifest["devDependencies"] : undefined;
  const types: unknown = JSON.parse(
    await readFile(resolve("node_modules/@types/bun/package.json"), "utf8"),
  );
  const own = isRecord(types) ? types["dependencies"] : undefined;
  const pinned = isRecord(dev) ? dev["bun-types"] : undefined;
  expect(pinned).toBe(isRecord(own) ? own["bun-types"] : undefined);
  expect(isRecord(dev) ? dev["@types/bun"] : undefined).toBe(pinned);
});

async function script(name: string): Promise<string> {
  const manifest: unknown = JSON.parse(await readFile(resolve("package.json"), "utf8"));
  const scripts = isRecord(manifest) ? manifest["scripts"] : undefined;
  const command = isRecord(scripts) ? scripts[name] : undefined;
  if (typeof command !== "string") throw new Error(`package.json scripts.${name} is missing`);
  return command;
}

/** Root-level source files: oxlint and dependency-cruiser only see the paths a script names. */
async function rootSourceFiles(): Promise<string[]> {
  const entries = await readdir(resolve("."), { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && /\.(?:[cm]?[jt]s|[jt]sx)$/u.test(entry.name))
    .map((entry) => entry.name);
}

test("the lint script denies warnings over every source folder; type-aware comes from the config", async () => {
  const lint = await script("lint");
  expect(lint).toContain("--deny-warnings");
  // options.typeAware in .oxlintrc.json is the single source (proven above); the flag would repeat it.
  expect(lint).not.toContain("--type-aware");
  for (const folder of ["apps", "packages", "scripts", "e2e"]) expect(lint).toContain(folder);
});

test("METRO-182 the lint script names every root-level source file", async () => {
  const lint = await script("lint");
  const files = await rootSourceFiles();
  expect(files).toContain("vitest.shared.ts");
  for (const file of files) expect(lint, file).toContain(file);
});

test("METRO-182 the import check names every root-level source file but its own config", async () => {
  const imports = await script("imports:check");
  const files = (await rootSourceFiles()).filter((file) => file !== ".dependency-cruiser.mts");
  expect(files).toContain("vitest.shared.ts");
  for (const file of files) expect(imports, file).toContain(file);
});

test("oxfmt sorts imports and package.json and ignores only generated or output paths", async () => {
  const format = await config(".oxfmtrc.json");
  expect(isRecord(format["sortImports"])).toBe(true);
  expect(format["sortPackageJson"]).toBe(true);
  expect(format["printWidth"]).toBe(100);
  const ignored = format["ignorePatterns"];
  expect(Array.isArray(ignored) && ignored).toContain("apps/api/worker-configuration.d.ts");
  for (const pattern of Array.isArray(ignored) ? ignored : [])
    expect(String(pattern)).not.toMatch(
      /^(apps|packages|scripts|e2e)\/(?!api\/worker-configuration)/u,
    );
});

test("METRO-182 the src test-runner ban says what it covers: every message names production code (src/)", async () => {
  const lint = await config(".oxlintrc.json");
  const overrides: unknown = lint["overrides"];
  const list: unknown[] = Array.isArray(overrides) ? overrides : [];
  const ban = list.find(
    (entry) =>
      isRecord(entry) && Array.isArray(entry["files"]) && entry["files"].includes("apps/**/src/**"),
  );
  const text = JSON.stringify(ban);
  expect(text).toContain("eslint/no-restricted-imports");
  const messages = [...text.matchAll(/"message":"([^"]*)"/gu)].map((match) => match[1]);
  expect(messages).toHaveLength(3);
  for (const message of messages)
    expect(message).toBe("Production code (src/) does not import the test runner.");
});

/**
 * Runs the repository's oxlint config with the flags of the `lint` script (its paths replaced by a throwaway
 * project) over one source file, so the result is what `bun run lint` would say about that file.
 */
async function lintLikeTheScript(source: string): Promise<{ exitCode: number; output: string }> {
  const flags = (await script("lint")).split(/\s+/u).filter((part) => part.startsWith("--"));
  const root = await mkdtemp(join(tmpdir(), "metro-typeaware-"));
  try {
    await writeFile(
      join(root, ".oxlintrc.json"),
      await readFile(resolve(".oxlintrc.json"), "utf8"),
    );
    await writeFile(
      join(root, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: { strict: true, noEmit: true, types: [] },
        include: ["*.ts"],
      }),
    );
    await writeFile(join(root, "fixture.ts"), source);
    const result = Bun.spawnSync(
      [
        "node",
        resolve("node_modules/oxlint/bin/oxlint"),
        "-c",
        join(root, ".oxlintrc.json"),
        ...flags,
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

test("METRO-182 the lint invocation is still type-aware without --type-aware: a floating promise is rejected", async () => {
  const handled = await lintLikeTheScript(
    "async function work(): Promise<void> {}\n\nexport async function run(): Promise<void> {\n  await work();\n}\n",
  );
  expect(handled.output).not.toContain("no-floating-promises");
  expect(handled.exitCode).toBe(0);
  const floating = await lintLikeTheScript(
    "async function work(): Promise<void> {}\n\nexport function run(): void {\n  work();\n}\n",
  );
  expect(floating.output).toContain("no-floating-promises");
  expect(floating.exitCode).not.toBe(0);
}, 30000);
