import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import rootConfig from "../../vitest.config";
import { isRecord } from "../lib/guards";
import { expectRejection } from "../lib/test-support";
import { validateConfiguration, validateRuntimes } from "./configuration";
import { gitleaksVersion } from "./tool-pins";

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "metro-config-"));
  for (const file of ["package.json", "mise.toml", "mise.lock", "bunfig.toml"])
    await cp(resolve(file), join(root, file));
  await cp(resolve(".mise"), join(root, ".mise"), { recursive: true });
  await mkdir(join(root, ".github"));
  await mkdir(join(root, "apps/api"), { recursive: true });
  await mkdir(join(root, "apps/web"), { recursive: true });
  await cp(resolve("vitest.config.ts"), join(root, "vitest.config.ts"));
  await cp(resolve("vitest.shared.ts"), join(root, "vitest.shared.ts"));
  await cp(resolve("apps/api/vitest.config.ts"), join(root, "apps/api/vitest.config.ts"));
  await cp(resolve("apps/web/vitest.config.ts"), join(root, "apps/web/vitest.config.ts"));
  await cp(resolve(".github/renovate.json5"), join(root, ".github/renovate.json5"));
  return root;
}

/** Runs `run` on a fresh copy of the real configuration with `file` rewritten by `edit` (null deletes it). */
async function withEdit(
  file: string,
  edit: ((source: string) => string) | null,
  run: (root: string) => Promise<void>,
): Promise<void> {
  const root = await fixture();
  try {
    const path = join(root, file);
    if (edit === null) await rm(path);
    else await writeFile(path, edit(await readFile(path, "utf8")));
    await run(root);
  } finally {
    await rm(root, { recursive: true });
  }
}

/** Edits package.json as an object. */
const packageJson =
  (change: (manifest: Record<string, unknown>, engines: Record<string, unknown>) => void) =>
  (source: string) => {
    const manifest: unknown = JSON.parse(source);
    if (!isRecord(manifest) || !isRecord(manifest["engines"]))
      throw new Error("package.json has no engines object");
    change(manifest, manifest["engines"]);
    return JSON.stringify(manifest);
  };

/** Removes only the n-th (0-based) `...sharedTestOptions,` of a config, so one project or the root can lose it alone. */
const dropSpread = (nth: number) => (source: string) => {
  let seen = -1;
  return source.replaceAll("...sharedTestOptions,", (match) => {
    seen += 1;
    return seen === nth ? "" : match;
  });
};

const spawnRenovate = (config: string) =>
  Bun.spawnSync(["renovate-config-validator", "--strict", config], {
    stdout: "pipe",
    stderr: "pipe",
  });

test("aligned required configuration passes, and a Renovate cooldown in other units is equivalent (FND-S2)", async () => {
  await withEdit(
    ".github/renovate.json5",
    (source) => source.replace('minimumReleaseAge: "3 days"', 'minimumReleaseAge: "72 hours"'),
    async (root) => {
      expect(await validateConfiguration(root)).toBeUndefined();
    },
  );
});

type Case = readonly [
  name: string,
  file: string,
  edit: ((source: string) => string) | null,
  message: string,
];

const CASES: readonly Case[] = [
  ["malformed bunfig.toml", "bunfig.toml", () => "{ invalid [", "bunfig.toml"],
  ["missing package.json", "package.json", null, "package.json"],
  ["missing engines", "package.json", packageJson((m) => delete m["engines"]), "engines"],
  ["wrong node", "package.json", packageJson((_, e) => (e["node"] = "24.22.2")), "tools.node"],
  [
    "METRO-92 non-exact engines.bun",
    "package.json",
    packageJson((_, e) => (e["bun"] = "^1.4.4")),
    "package.json engines.bun: exact stable version required",
  ],
  [
    "METRO-92 non-exact engines.node",
    "package.json",
    packageJson((_, e) => (e["node"] = 26)),
    "package.json engines.node: exact stable version required",
  ],
  [
    "wrong packageManager",
    "package.json",
    packageJson((m) => (m["packageManager"] = "bun@1.4.0")),
    "packageManager",
  ],
  ...(
    [
      ["removed", undefined],
      ["widened", ["esbuild"]],
      ["not an array", "esbuild"],
      ["with a non-string entry", [1]],
    ] as const
  ).map(([change, value]): Case => [
    `METRO-46 trustedDependencies ${change}`,
    "package.json",
    packageJson((m) => {
      if (value === undefined) delete m["trustedDependencies"];
      else m["trustedDependencies"] = value;
    }),
    "trustedDependencies",
  ]),
  ["missing install table", "bunfig.toml", () => "", "bunfig.toml install"],
  ...(
    [
      ["exact", "false"],
      ["auto", '"auto"'],
      ["linker", '"hoisted"'],
      ["saveTextLockfile", "false"],
    ] as const
  ).map(([field, value]): Case => [
    `bunfig policy drift: ${field}`,
    "bunfig.toml",
    (source) => source.replace(new RegExp(`${field} = [^\\r\\n]+`, "u"), `${field} = ${value}`),
    `install.${field}`,
  ]),
  [
    "FND-S3 bunfig without minimumReleaseAge",
    "bunfig.toml",
    (source) => source.replace(/minimumReleaseAge = \d+\r?\n/u, ""),
    "install.minimumReleaseAge",
  ],
  [
    "FND-S3 shorter Bun cooldown",
    "bunfig.toml",
    (source) => source.replace(/minimumReleaseAge = \d+/u, "minimumReleaseAge = 86400"),
    "install.minimumReleaseAge",
  ],
  [
    "METRO-35 bunfig without randomize",
    "bunfig.toml",
    (source) => source.replace(/randomize = true\r?\n/u, ""),
    "test.randomize",
  ],
  [
    "METRO-35 randomize switched off",
    "bunfig.toml",
    (source) => source.replace("randomize = true", "randomize = false"),
    "test.randomize",
  ],
  [
    "METRO-35 fixed seed in bunfig",
    "bunfig.toml",
    (source) => source.replace("randomize = true", "randomize = true\nseed = 2444615283"),
    "test.seed",
  ],
  [
    "METRO-35 bunfig without a [test] table",
    "bunfig.toml",
    (source) => source.slice(0, source.indexOf("[test]")),
    "bunfig.toml test",
  ],
  [
    "FND-H6 missing Gitleaks pin",
    "mise.toml",
    (source) => source.replace(/gitleaks = "[^"]+"\n/u, ""),
    "tools.gitleaks",
  ],
  ...["gitleaks", "actionlint", "shellcheck", "zizmor"].map((tool): Case => [
    `FND-H6 non-exact ${tool} pin`,
    "mise.toml",
    (source) => source.replace(new RegExp(`${tool} = "[^"]+"`, "u"), `${tool} = "latest"`),
    `tools.${tool}`,
  ]),
  [
    "FND-H6 Gitleaks pin drifted from mise.lock (METRO-45)",
    "mise.toml",
    (source) => source.replace(/gitleaks = "[^"]+"/u, 'gitleaks = "9.1.2"'),
    "gitleaks",
  ],
  [
    "FND-H6 a mise task without a description",
    "mise.toml",
    (source) => source.replace(/\[tasks\.scan\]\ndescription = "[^"]+"\n/u, "[tasks.scan]\n"),
    "tasks.scan.description",
  ],
  ["FND-S2 missing Renovate configuration", ".github/renovate.json5", null, "renovate.json5"],
  [
    "FND-S2 Renovate cooldown that differs from bunfig",
    ".github/renovate.json5",
    (source) => source.replace('minimumReleaseAge: "3 days"', 'minimumReleaseAge: "2 days"'),
    "minimumReleaseAge",
  ],
  [
    "FND-S2 Renovate configuration without minimumReleaseAge",
    ".github/renovate.json5",
    (source) => source.replace(/^\s*minimumReleaseAge: "3 days",\r?\n/mu, ""),
    "minimumReleaseAge",
  ],
  [
    "METRO-77 shared options without sequence.shuffle",
    "vitest.shared.ts",
    (source) => source.replace("sequence: { shuffle: true },", ""),
    "sequence.shuffle",
  ],
  [
    "METRO-77 shuffle switched off",
    "vitest.shared.ts",
    (source) => source.replace("shuffle: true", "shuffle: false"),
    "sequence.shuffle",
  ],
  [
    "METRO-77 fixed seed in the shared options",
    "vitest.shared.ts",
    (source) => source.replace("shuffle: true", "shuffle: true, seed: 42"),
    "sequence.seed",
  ],
  [
    "METRO-77 fixed seed in a project Vitest config",
    "apps/api/vitest.config.ts",
    (source) => source.replace("test: {", "test: { sequence: { seed: 7 },"),
    "apps/api/vitest.config.ts",
  ],
  [
    "METRO-77 shuffle off in a project Vitest config",
    "apps/web/vitest.config.ts",
    (source) => source.replace("test: {", "test: { sequence: { shuffle: false },"),
    "apps/web/vitest.config.ts",
  ],
  ...["apps/api/vitest.config.ts", "apps/web/vitest.config.ts"].map((file): Case => [
    `METRO-77 ${file} without the shared options spread`,
    file,
    dropSpread(0),
    `${file}: must spread sharedTestOptions`,
  ]),
  // METRO-176: the gate names the inline project that dropped the spread; the root keeping its own does not hide it.
  ...(
    [
      [0, "vitest.config.ts: must spread sharedTestOptions"],
      [1, "vitest.config.ts: project core must spread sharedTestOptions"],
      [2, "vitest.config.ts: project contracts must spread sharedTestOptions"],
    ] as const
  ).map(([nth, message]): Case => [
    `METRO-176 root config spread #${nth} missing`,
    "vitest.config.ts",
    dropSpread(nth),
    message,
  ]),
  // METRO-176: an entry that is neither a directory string nor an inline object fails closed.
  ...["defineProject({ test: {} })", "sharedProject", "...moreProjects"].map((entry): Case => [
    `METRO-176 projects entry ${entry}`,
    "vitest.config.ts",
    (source) => source.replace('"apps/web",', `"apps/web",\n      ${entry},`),
    "vitest.config.ts: projects entry must be a directory string or an inline object",
  ]),
  ["METRO-77 missing shared options file", "vitest.shared.ts", null, "vitest.shared.ts"],
  ["METRO-77 missing root Vitest config", "vitest.config.ts", null, "vitest.config.ts"],
];

for (const [name, file, edit, message] of CASES)
  test(`rejects ${name}`, () =>
    withEdit(file, edit, async (root) => {
      await expectRejection(validateConfiguration(root), message);
    }));

test("FND-H6 gitleaksVersion reads mise.toml and rejects a missing pin; the secrets script does not hardcode one", async () => {
  await withEdit(
    "mise.toml",
    (source) => source.replace(/gitleaks = "[^"]+"/u, 'gitleaks = "9.1.2"'),
    async (root) => {
      expect(await gitleaksVersion(root)).toBe("9.1.2");
    },
  );
  await withEdit(
    "mise.toml",
    (source) => source.replace(/gitleaks = "[^"]+"\n/u, ""),
    async (root) => {
      await expectRejection(gitleaksVersion(root), "tools.gitleaks");
    },
  );
  const source = await readFile(resolve("scripts/gates/secrets.ts"), "utf8");
  expect(source).not.toMatch(/gitleaks@\d/u);
  expect(source).toContain("gitleaksVersion");
});

test("validateRuntimes accepts the pinned runtimes and rejects either one drifting", () => {
  const pinned = { bun: "1.4.4", node: "26.13.0" };
  expect(() => validateRuntimes(pinned, pinned)).not.toThrow();
  for (const actual of [
    { bun: "1.4.0", node: "26.13.0" },
    { bun: "1.4.4", node: "24.22.2" },
  ])
    expect(() => validateRuntimes(pinned, actual)).toThrow("Runtime mismatch");
});

test("FND-S2 the real Renovate configuration passes the pinned strict validator", () => {
  const result = spawnRenovate(resolve(".github/renovate.json5"));
  expect(result.exitCode).toBe(0);
}, 30000);

test("FND-S2 a Renovate fixture with an unknown option fails the pinned validator", async () => {
  await withEdit(
    ".github/renovate.json5",
    (source) =>
      source.replace("prConcurrentLimit: 5,", "prConcurrentLimit: 5,\n  bogusOption: true,"),
    async (root) => {
      const result = spawnRenovate(join(root, ".github/renovate.json5"));
      expect(result.exitCode).not.toBe(0);
      expect(result.stdout.toString() + result.stderr.toString()).toContain("bogusOption");
    },
  );
}, 60000);

test("METRO-46 the repository trusts no dependency install scripts", async () => {
  const manifest: unknown = JSON.parse(await readFile(resolve("package.json"), "utf8"));
  if (!isRecord(manifest)) throw new Error("package.json is not an object");
  expect(manifest["trustedDependencies"]).toEqual([]);
});

test("METRO-35 the real bunfig enables randomized test order without a fixed seed", async () => {
  await validateConfiguration(resolve("."));
  const parsed: unknown = Bun.TOML.parse(await readFile(resolve("bunfig.toml"), "utf8"));
  if (!isRecord(parsed) || !isRecord(parsed["test"])) throw new Error("bunfig.toml has no [test]");
  expect(parsed["test"]["randomize"]).toBe(true);
  expect(parsed["test"]["seed"]).toBeUndefined();
});

// ADR-0016: a Vitest config is held to the same ordering rule as bunfig.toml (shuffle on, no fixed seed).
// A project does not inherit the root `test.sequence`, so the rule lives in vitest.shared.ts and every
// Vitest config must spread it (proven in workerd: a root-only `shuffle` left in-file order fixed).
test("METRO-77 the real Vitest configs shuffle through the shared options without a fixed seed", async () => {
  await validateConfiguration(resolve("."));
  const shared = await readFile(resolve("vitest.shared.ts"), "utf8");
  expect(shared).toMatch(/shuffle: true/u);
  expect(shared).not.toMatch(/\bseed\s*:/u);
  for (const file of ["vitest.config.ts", "apps/api/vitest.config.ts", "apps/web/vitest.config.ts"])
    expect(await readFile(resolve(file), "utf8")).toContain("sharedTestOptions");
});

// ADR-0016: a file must run under exactly one runner. Every project the root Vitest config lists is a
// directory Bun must ignore, or its tests would run twice (and under Bun they would have no DOM).
test("METRO-79 Bun ignores every directory the root Vitest config lists as a project", async () => {
  // A project is a directory name or, for the pure packages, an inline object whose test.root is the directory.
  const directories = (rootConfig.test?.projects ?? []).map((project) =>
    isRecord(project) && isRecord(project["test"]) ? project["test"]["root"] : project,
  );
  const expected = ["apps/api", "apps/web", "packages/core", "packages/contracts"];
  expect(directories).toEqual(expected);
  const bunfig: unknown = Bun.TOML.parse(await readFile(resolve("bunfig.toml"), "utf8"));
  const section = isRecord(bunfig) ? bunfig["test"] : undefined;
  const ignored = isRecord(section) ? section["pathIgnorePatterns"] : undefined;
  expect(ignored).toEqual(expected.map((directory) => `${directory}/**`));
});
