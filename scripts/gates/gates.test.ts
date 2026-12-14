import { randomBytes } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";

import { cleanGitEnv } from "../lib/git-env";

async function fixture(run: (root: string) => Promise<void>) {
  await mkdir(".local", { recursive: true });
  const root = await mkdtemp(resolve(".local/gates-"));
  try {
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

for (const kind of ["cycle", "unresolved"]) {
  test(`import gate rejects ${kind}`, () =>
    fixture(async (root) => {
      await writeFile(
        join(root, "a.ts"),
        kind === "cycle" ? 'import "./b";' : 'import "./absent";',
      );
      if (kind === "cycle") await writeFile(join(root, "b.ts"), 'import "./a";');
      const result = Bun.spawnSync(["bun", "run", "imports", root]);
      expect(result.stdout.toString() + result.stderr.toString()).toContain(
        kind === "cycle" ? "no-cycles" : "no-unresolved",
      );
      expect(result.exitCode).not.toBe(0);
    }));
}

test("bundle gate rejects absent production artifacts", () =>
  fixture(async (root) => {
    const result = Bun.spawnSync(["node", resolve("scripts/gates/bundle.ts"), root]);
    expect(result.stderr.toString()).toContain("No production JS/CSS artifacts found");
    expect(result.exitCode).not.toBe(0);
  }));

const git = (root: string, ...args: string[]) =>
  Bun.spawnSync(["git", "-C", root, ...args], { env: cleanGitEnv() });

test(
  "secret gate rejects a generated fake credential in tracked temporary source",
  () =>
    fixture(async (root) => {
      expect(Bun.spawnSync(["git", "init", root], { env: cleanGitEnv() }).exitCode).toBe(0);
      const token = ["gh", "p_", "Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4zAB7c"].join("");
      await writeFile(join(root, "fixture.ts"), `export const token = ${JSON.stringify(token)};`);
      expect(git(root, "add", "fixture.ts").exitCode).toBe(0);
      const result = Bun.spawnSync(["node", resolve("scripts/gates/secrets.ts"), root], {
        env: cleanGitEnv(),
      });
      expect(result.stdout.toString() + result.stderr.toString()).toContain("leaks found");
      expect(result.exitCode).not.toBe(0);
    }),
  30000,
);

test(
  "secret gate scans the requested repository even when GIT_DIR points elsewhere",
  () =>
    fixture(async (root) => {
      const decoy = `${root}-decoy`;
      try {
        expect(Bun.spawnSync(["git", "init", root], { env: cleanGitEnv() }).exitCode).toBe(0);
        expect(Bun.spawnSync(["git", "init", decoy], { env: cleanGitEnv() }).exitCode).toBe(0);
        const token = ["gh", "p_", "Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4zAB7c"].join("");
        await writeFile(join(root, "fixture.ts"), `export const token = ${JSON.stringify(token)};`);
        expect(git(root, "add", "fixture.ts").exitCode).toBe(0);
        const result = Bun.spawnSync(["node", resolve("scripts/gates/secrets.ts"), root], {
          env: { ...cleanGitEnv(), GIT_DIR: join(decoy, ".git") },
        });
        expect(result.stdout.toString() + result.stderr.toString()).toContain("leaks found");
        expect(result.exitCode).not.toBe(0);
      } finally {
        await rm(decoy, { recursive: true, force: true });
      }
    }),
  30000,
);

test("secret gate rejects tracked symlinks instead of following them", () =>
  fixture(async (root) => {
    expect(Bun.spawnSync(["git", "init", root], { env: cleanGitEnv() }).exitCode).toBe(0);
    await writeFile(join(root, "target.txt"), "../outside-secret");
    const hash = git(root, "hash-object", "-w", "target.txt").stdout.toString().trim();
    expect(hash).toMatch(/^[0-9a-f]{40,64}$/u);
    expect(
      git(root, "update-index", "--add", "--cacheinfo", `120000,${hash},link.txt`).exitCode,
    ).toBe(0);
    const result = Bun.spawnSync(["node", resolve("scripts/gates/secrets.ts"), root], {
      env: cleanGitEnv(),
    });
    expect(result.stderr.toString()).toContain("Tracked symlink or submodule");
    expect(result.exitCode).not.toBe(0);
  }));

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

const SCREEN_KEY = "src/features/nearby/Nearby.tsx";

/**
 * A Vite manifest naming `entry` as the index.html entry and every `lazy` entry (manifest key to file) as a
 * dynamic import. METRO-116: a lazy chunk needs a class, so the keys are real ones.
 */
/**
 * A manifest with an entry and lazy chunks. As in the app, a route table loads every `src/features/` chunk except
 * `unrouted`: those are the screens (planning#207).
 */
async function writeManifest(
  root: string,
  entry: string,
  lazy: Record<string, string> = {},
  unrouted: readonly string[] = [],
) {
  await mkdir(join(root, ".vite"), { recursive: true });
  const chunks = Object.fromEntries(
    Object.entries(lazy).map(([key, file]) => [key, { file, isDynamicEntry: true }]),
  );
  const screens = Object.keys(lazy).filter(
    (key) => key.startsWith("src/features/") && !unrouted.includes(key),
  );
  const table =
    screens.length === 0
      ? {}
      : { "src/routes.tsx": { file: "routes.js", isDynamicEntry: true, dynamicImports: screens } };
  await writeFile(
    join(root, ".vite", "manifest.json"),
    JSON.stringify({
      "index.html": { file: entry, isEntry: true, dynamicImports: Object.keys(lazy) },
      ...chunks,
      ...table,
    }),
  );
}
const runBundle = (root: string) =>
  Bun.spawnSync(["node", resolve("scripts/gates/bundle.ts"), root]);

test("bundle gate rejects a first visit over the raw budget", () =>
  fixture(async (root) => {
    await writeFile(join(root, "large.js"), "x".repeat(250_001));
    await writeManifest(root, "large.js");
    const result = runBundle(root);
    expect(result.stderr.toString()).toContain("Bundle budget exceeded for the first visit");
    expect(result.stderr.toString()).not.toContain("First-visit set cannot be computed");
    expect(result.exitCode).not.toBe(0);
  }));

test("bundle gate rejects a first visit that exceeds only the gzip budget", () =>
  fixture(async (root) => {
    // Incompressible bytes: raw size stays under the raw cap while gzip exceeds its cap.
    await writeFile(join(root, "dense.js"), randomBytes(81_000));
    await writeManifest(root, "dense.js");
    const result = runBundle(root);
    expect(result.stderr.toString()).toContain("Bundle budget exceeded for the first visit");
    expect(result.stderr.toString()).not.toContain("First-visit set cannot be computed");
    expect(result.exitCode).not.toBe(0);
  }));

test("bundle gate accepts artifacts within budget and prints every total", () =>
  fixture(async (root) => {
    await writeFile(join(root, "small.js"), "console.log(1);\n");
    await writeManifest(root, "small.js");
    const result = runBundle(root);
    expect(result.stdout.toString()).toContain("small.js: 16 raw;");
    expect(result.stdout.toString()).toContain("First-visit JS:");
    expect(result.stdout.toString()).toContain("First-visit CSS:");
    expect(result.exitCode).toBe(0);
  }));

test("bundle gate: a lazy screen exactly at its raw limit leaves the first visit unchanged and passes", () =>
  fixture(async (root) => {
    await writeFile(join(root, "entry.js"), "x".repeat(1000));
    await writeFile(join(root, "lazy.js"), "y".repeat(108_900));
    await writeManifest(root, "entry.js", { [SCREEN_KEY]: "lazy.js" });
    const result = runBundle(root);
    expect(result.stdout.toString()).toContain("lazy.js: 108900 raw;");
    expect(result.stdout.toString()).toContain("; lazy (nearby/Nearby)");
    expect(result.stdout.toString()).toContain("First-visit JS: 1000 bytes raw;");
    expect(result.stderr.toString()).toBe("");
    expect(result.exitCode).toBe(0);
  }));

test("bundle gate: a lazy screen one byte over its raw limit fails on the screen limit, though it gzips small", () =>
  fixture(async (root) => {
    await writeFile(join(root, "entry.js"), "x".repeat(1000));
    await writeFile(join(root, "lazy.js"), "y".repeat(108_901));
    await writeManifest(root, "entry.js", { [SCREEN_KEY]: "lazy.js" });
    const result = runBundle(root);
    expect(result.stderr.toString()).toContain("Lazy screen limit exceeded for nearby");
    expect(result.stderr.toString()).not.toContain("Bundle budget exceeded");
    expect(result.exitCode).not.toBe(0);
  }));

test("bundle gate: a lazy screen over its gzip limit fails on the screen limit alone", () =>
  fixture(async (root) => {
    await writeFile(join(root, "entry.js"), "x".repeat(1000));
    // Incompressible bytes: the screen's gzip exceeds the 36,700 per-screen limit (planning#207).
    await writeFile(join(root, "lazy.js"), randomBytes(37_500));
    await writeManifest(root, "entry.js", { [SCREEN_KEY]: "lazy.js" });
    const result = runBundle(root);
    expect(result.stderr.toString()).toContain("Lazy screen limit exceeded for nearby");
    expect(result.stderr.toString()).not.toContain("Bundle budget exceeded");
    expect(result.exitCode).not.toBe(0);
  }));

test("bundle gate: a deferred shell chunk over its limit fails on that limit alone", () =>
  fixture(async (root) => {
    await writeFile(join(root, "entry.js"), "x".repeat(1000));
    // Random bytes barely compress: over the deferred shell gzip limit (15,500 since planning#197).
    await writeFile(join(root, "reveal.js"), randomBytes(16_000));
    await writeManifest(root, "entry.js", { "src/theme/reveal.ts": "reveal.js" });
    const result = runBundle(root);
    expect(result.stderr.toString()).toContain("Deferred shell limit exceeded");
    expect(result.stderr.toString()).not.toContain("Total lazy ceiling exceeded");
    expect(result.exitCode).not.toBe(0);
  }));

test("bundle gate: lazy buckets each within their limits but one byte over the total lazy ceiling fail on the ceiling alone", () =>
  fixture(async (root) => {
    await writeFile(join(root, "entry.js"), "x".repeat(1000));
    // 107,000 + 28,000 + 20,901 + 21,700 + 27,100 = 204,701 raw: Nearby, Settings, the deferred shell, Route and fare
    // and Station detail are each under their own limit.
    await writeFile(join(root, "lazy.js"), "y".repeat(107_000));
    await writeFile(join(root, "settings.js"), "s".repeat(28_000));
    await writeFile(join(root, "reveal.js"), "z".repeat(20_901));
    await writeFile(join(root, "fare.js"), "w".repeat(21_700));
    await writeFile(join(root, "station.js"), "v".repeat(27_100));
    await writeManifest(root, "entry.js", {
      [SCREEN_KEY]: "lazy.js",
      "src/features/settings/SettingsScreen.tsx": "settings.js",
      "src/theme/reveal.ts": "reveal.js",
      "src/features/fare/FareScreen.tsx": "fare.js",
      "src/features/station/StationScreen.tsx": "station.js",
    });
    const result = runBundle(root);
    expect(result.stderr.toString().trim()).toBe(
      "Total lazy ceiling exceeded: 204700 raw / 68300 gzip bytes",
    );
    expect(result.exitCode).not.toBe(0);
  }));

test("bundle gate: a map layer chunk over its limit fails on that limit alone (planning#177)", () =>
  fixture(async (root) => {
    await writeFile(join(root, "entry.js"), "x".repeat(1000));
    await writeFile(join(root, "layer.js"), "m".repeat(32_501));
    await writeManifest(root, "entry.js", { "src/shell/map/MapLayer.tsx": "layer.js" });
    const result = runBundle(root);
    expect(result.stdout.toString()).toContain("layer.js: 32501 raw;");
    expect(result.stdout.toString()).toContain("; lazy (map-layer)");
    expect(result.stderr.toString().trim()).toBe(
      "Map layer limit exceeded: 32500 raw / 12100 gzip bytes",
    );
    expect(result.exitCode).not.toBe(0);
  }));

test("bundle gate fails closed on a lazy chunk with no class, however small", () =>
  fixture(async (root) => {
    await writeFile(join(root, "entry.js"), "x".repeat(1000));
    await writeFile(join(root, "route.js"), "y");
    // A feature chunk the route table does not load is no screen (planning#207).
    const key = "src/features/route/Route.tsx";
    await writeManifest(root, "entry.js", { [key]: "route.js" }, [key]);
    const result = runBundle(root);
    expect(result.stderr.toString()).toContain("Unclassified lazy chunk");
    expect(result.stderr.toString()).toContain(key);
    expect(result.exitCode).not.toBe(0);
  }));

test("bundle gate fails closed when the build has no manifest", () =>
  fixture(async (root) => {
    await writeFile(join(root, "small.js"), "console.log(1);\n");
    const result = runBundle(root);
    expect(result.stderr.toString()).toContain("First-visit set cannot be computed");
    expect(result.exitCode).not.toBe(0);
  }));

const FAKE_TOKEN = ["gh", "p_", "Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4zAB7c"].join("");
const secretScan = (root: string) =>
  Bun.spawnSync(["node", resolve("scripts/gates/secrets.ts"), root], { env: cleanGitEnv() });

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
  "secret gate accepts a symlink to a tracked regular file",
  () =>
    fixture(async (root) => {
      expect(Bun.spawnSync(["git", "init", root], { env: cleanGitEnv() }).exitCode).toBe(0);
      await trackFile(root, "AGENTS.md", "plain instructions\n");
      await trackLink(root, "CLAUDE.md", "AGENTS.md", "scratch-link.txt");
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
      expect(Bun.spawnSync(["git", "init", root], { env: cleanGitEnv() }).exitCode).toBe(0);
      await trackFile(root, "AGENTS.md", `export const token = ${JSON.stringify(FAKE_TOKEN)};\n`);
      await trackLink(root, "CLAUDE.md", "AGENTS.md", "scratch-link.txt");
      const result = secretScan(root);
      expect(result.stdout.toString() + result.stderr.toString()).toContain("leaks found");
      expect(result.exitCode).not.toBe(0);
    }),
  30000,
);

test(
  "secret gate resolves a symlink target relative to the link's directory",
  () =>
    fixture(async (root) => {
      expect(Bun.spawnSync(["git", "init", root], { env: cleanGitEnv() }).exitCode).toBe(0);
      await trackFile(root, "docs/guide.md", "guide\n");
      await trackLink(root, "docs/alias.md", "guide.md", "scratch-link.txt");
      expect(secretScan(root).exitCode).toBe(0);
    }),
  30000,
);

for (const target of [
  "/etc/passwd",
  "../outside",
  "sub/../AGENTS.md",
  "./AGENTS.md",
  "..\\outside",
  "C:\\secret",
  "missing.md",
  "other-link",
  "AGENTS.md\nsecond",
  "AGENTS.md\n",
  "",
]) {
  test(
    `secret gate rejects an unsafe symlink target ${JSON.stringify(target)}`,
    () =>
      fixture(async (root) => {
        expect(Bun.spawnSync(["git", "init", root], { env: cleanGitEnv() }).exitCode).toBe(0);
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
      expect(Bun.spawnSync(["git", "init", root], { env: cleanGitEnv() }).exitCode).toBe(0);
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
