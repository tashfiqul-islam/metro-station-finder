import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";

import { cleanGitEnv } from "../lib/git-env";
import { isRecord } from "../lib/guards";
import { CUT_BYTES_FIRST, FIRST_VISIT_JS_BUDGET } from "./bundle-budget";

// Outside the repository: editors and their extensions scan the workspace and hold handles on new
// folders, so removing them fails with EBUSY on Windows (planning#228).
async function fixture(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "metro-gates-"));
  try {
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

/**
 * The `imports` script from package.json with its repository paths made absolute, so it can run with the
 * fixture as its working directory: dependency-cruiser resolves its argument against the working directory.
 */
async function importGate(): Promise<string[]> {
  const manifest: unknown = JSON.parse(await readFile("package.json", "utf8"));
  const scripts = isRecord(manifest) ? manifest["scripts"] : undefined;
  const script = isRecord(scripts) ? scripts["imports"] : undefined;
  if (typeof script !== "string") throw new Error("package.json scripts.imports is missing");
  return script.split(" ").map((token, index, tokens) => {
    if (index === 0 || token.startsWith("-")) return token;
    // Node takes an `--import` target as a module specifier, so an absolute Windows path must be a URL.
    return tokens[index - 1] === "--import" ? pathToFileURL(resolve(token)).href : resolve(token);
  });
}

for (const kind of ["cycle", "unresolved"]) {
  test(`import gate rejects ${kind}`, () =>
    fixture(async (root) => {
      await writeFile(
        join(root, "a.ts"),
        kind === "cycle" ? 'import "./b";' : 'import "./absent";',
      );
      if (kind === "cycle") await writeFile(join(root, "b.ts"), 'import "./a";');
      const result = Bun.spawnSync([...(await importGate()), "."], { cwd: root });
      expect(result.stdout.toString() + result.stderr.toString()).toContain(
        kind === "cycle" ? "no-cycles" : "no-unresolved",
      );
      expect(result.exitCode).not.toBe(0);
    }));
}

test("type gate rejects malformed existing domain data", () =>
  fixture(async (root) => {
    await writeFile(
      join(root, "fixture.ts"),
      `import type { Coordinate } from ${JSON.stringify(resolve("packages/core/src/geo/coordinate").replaceAll("\\", "/"))}; export const data: Coordinate = { lat: 'north', lng: 90 };`,
    );
    await writeFile(
      join(root, "tsconfig.json"),
      JSON.stringify({
        extends: resolve("packages/core/tsconfig.json"),
        include: ["./fixture.ts"],
        exclude: [],
      }),
    );
    const result = Bun.spawnSync([
      "bun",
      "run",
      "tsc",
      "-p",
      join(root, "tsconfig.json"),
      "--pretty",
      "false",
    ]);
    expect(result.stdout.toString()).toContain("TS2322");
    expect(result.exitCode).not.toBe(0);
  }));

// The bundle budget rules are proven in-process in bundle-budget.test.ts; these run the real CLI entry.
const runBundle = (root: string) =>
  Bun.spawnSync(["node", resolve("scripts/gates/bundle.ts"), root]);

async function writeManifest(root: string, entry: string) {
  await mkdir(join(root, ".vite"), { recursive: true });
  await writeFile(
    join(root, ".vite", "manifest.json"),
    JSON.stringify({ "index.html": { file: entry, isEntry: true } }),
  );
}

test("bundle gate CLI rejects absent artifacts and a missing manifest", () =>
  fixture(async (root) => {
    const empty = runBundle(root);
    expect(empty.stderr.toString()).toContain("No production JS/CSS artifacts found");
    expect(empty.exitCode).not.toBe(0);
    await writeFile(join(root, "small.js"), "console.log(1);\n");
    const noManifest = runBundle(root);
    expect(noManifest.stderr.toString()).toContain("First-visit set cannot be computed");
    expect(noManifest.exitCode).not.toBe(0);
  }));

test("bundle gate CLI accepts artifacts within budget and rejects a first visit over the raw budget", () =>
  fixture(async (root) => {
    await writeFile(join(root, "small.js"), "console.log(1);\n");
    await writeManifest(root, "small.js");
    const ok = runBundle(root);
    expect(ok.stdout.toString()).toContain("small.js: 16 raw;");
    expect(ok.exitCode).toBe(0);
    await writeFile(join(root, "small.js"), "x".repeat(FIRST_VISIT_JS_BUDGET.raw + 1));
    const over = runBundle(root);
    expect(over.stderr.toString()).toContain("Bundle budget exceeded for the first visit");
    expect(over.stderr.toString()).toContain(CUT_BYTES_FIRST);
    expect(over.exitCode).not.toBe(0);
  }));

const git = (root: string, ...args: string[]) =>
  Bun.spawnSync(["git", "-C", root, ...args], { env: cleanGitEnv() });
const FAKE_TOKEN = ["gh", "p_", "Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4zAB7c"].join("");
const secretScan = (root: string, env: Record<string, string> = cleanGitEnv()) =>
  Bun.spawnSync(["node", resolve("scripts/gates/secrets.ts"), root], { env });
const gitInit = (root: string) =>
  expect(Bun.spawnSync(["git", "init", root], { env: cleanGitEnv() }).exitCode).toBe(0);

/** Track `path` as a git symlink with the given target text, without touching the file system. */
async function trackLink(root: string, path: string, target: string, scratch: string) {
  await writeFile(join(root, scratch), target);
  const hash = git(root, "hash-object", "-w", scratch).stdout.toString().trim();
  expect(git(root, "update-index", "--add", "--cacheinfo", `120000,${hash},${path}`).exitCode).toBe(
    0,
  );
}

async function trackFile(root: string, path: string, content: string) {
  await mkdir(join(root, path, ".."), { recursive: true });
  await writeFile(join(root, path), content);
  expect(git(root, "add", path).exitCode).toBe(0);
}

test(
  "secret gate finds a generated fake credential in the requested repository even when GIT_DIR points elsewhere",
  () =>
    fixture(async (root) => {
      const decoy = `${root}-decoy`;
      try {
        gitInit(root);
        gitInit(decoy);
        await trackFile(root, "fixture.ts", `export const token = ${JSON.stringify(FAKE_TOKEN)};`);
        const result = secretScan(root, { ...cleanGitEnv(), GIT_DIR: join(decoy, ".git") });
        expect(result.stdout.toString() + result.stderr.toString()).toContain("leaks found");
        expect(result.exitCode).not.toBe(0);
      } finally {
        await rm(decoy, { recursive: true, force: true });
      }
    }),
  30000,
);

test(
  "secret gate accepts a symlink to a tracked regular file, resolved relative to the link's directory",
  () =>
    fixture(async (root) => {
      gitInit(root);
      await trackFile(root, "AGENTS.md", "plain instructions\n");
      await trackLink(root, "CLAUDE.md", "AGENTS.md", "scratch-a.txt");
      await trackFile(root, "docs/guide.md", "guide\n");
      await trackLink(root, "docs/alias.md", "guide.md", "scratch-b.txt");
      const result = secretScan(root);
      expect(result.stderr.toString()).not.toContain("Tracked symlink");
      expect(result.exitCode).toBe(0);
    }),
  30000,
);

test(
  "secret gate still finds a credential behind an accepted symlink",
  () =>
    fixture(async (root) => {
      gitInit(root);
      await trackFile(root, "AGENTS.md", `export const token = ${JSON.stringify(FAKE_TOKEN)};\n`);
      await trackLink(root, "CLAUDE.md", "AGENTS.md", "scratch-link.txt");
      const result = secretScan(root);
      expect(result.stdout.toString() + result.stderr.toString()).toContain("leaks found");
      expect(result.exitCode).not.toBe(0);
    }),
  30000,
);

// One target per way a link can be unsafe: absolute or drive path, a trailing newline, a `.` or `..` segment,
// a target that is not tracked, and a link to another link.
for (const target of [
  "",
  "/etc/passwd",
  "C:\\secret",
  "AGENTS.md\n",
  "../outside",
  "sub/../AGENTS.md",
  "./AGENTS.md",
  "missing.md",
  "other-link",
]) {
  test(
    `secret gate rejects an unsafe symlink target ${JSON.stringify(target)}`,
    () =>
      fixture(async (root) => {
        gitInit(root);
        await trackFile(root, "AGENTS.md", "plain\n");
        await trackLink(root, "other-link", "AGENTS.md", "scratch-a.txt");
        await trackLink(root, "bad-link", target, "scratch-b.txt");
        const result = secretScan(root);
        expect(result.stderr.toString()).toContain("Tracked symlink or submodule");
        expect(result.stderr.toString()).toContain("bad-link");
        expect(result.exitCode).not.toBe(0);
      }),
    30000,
  );
}

test(
  "secret gate still rejects a submodule entry",
  () =>
    fixture(async (root) => {
      gitInit(root);
      await trackFile(root, "AGENTS.md", "plain\n");
      expect(
        git(
          root,
          "update-index",
          "--add",
          "--cacheinfo",
          "160000,0123456789abcdef0123456789abcdef01234567,vendor/sub",
        ).exitCode,
      ).toBe(0);
      const result = secretScan(root);
      expect(result.stderr.toString()).toContain("Tracked symlink or submodule");
      expect(result.exitCode).not.toBe(0);
    }),
  30000,
);
