import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { isRecord } from "../lib/guards";
import {
  foreignMiseTools,
  MISE_CEILING_FIX,
  MISE_GLOBAL_FIX,
  miseConfigProblem,
  parseMiseConfigs,
} from "./mise-config";

const ROOT = resolve("/work/repo");
const repo = { path: join(ROOT, "mise.toml"), tools: ["bun", "node"], override: false };
const outside = (path: string, tools: string[], override = false) => ({
  path: resolve(path),
  tools,
  override,
});

test("only tools a config outside the repository adds, or an outside override forces, are reported", () => {
  const global = outside("/home/me/.config/mise/config.toml", ["node", "go"]);
  expect(foreignMiseTools(ROOT, [repo, global])).toEqual([`go (${global.path})`]);
  // A repository pin repeated by a parent checkout is harmless.
  expect(foreignMiseTools(ROOT, [repo, outside("/work/mise.toml", ["bun", "node"])])).toEqual([]);
  const forced = outside("/home/me/.config/mise/config.override.toml", ["node"], true);
  expect(foreignMiseTools(ROOT, [repo, forced])).toEqual([`node (${forced.path})`]);
});

test("an unexpected mise config ls shape fails visibly", () => {
  expect(() => parseMiseConfigs({})).toThrow("did not return an array");
  expect(() => parseMiseConfigs([{ path: "x", tools: [1], override: false }])).toThrow(
    "without path, tools and override",
  );
  expect(parseMiseConfigs([repo])).toEqual([repo]);
});

test("a missing mise fails with setup advice and no spawn error text", () => {
  expect(miseConfigProblem(resolve("."), { PATH: "" })).toBe(
    "`mise config ls --json` failed. Is mise installed and on PATH? Run the documented mise setup.",
  );
});

test("a global config that is also in a parent folder gets the ceiling fix; one elsewhere does not", async () => {
  const dir = await mkdtemp(join(tmpdir(), "metro-mise-fix-"));
  try {
    const problem = (global: string, parentFolder: boolean) =>
      miseConfigProblem(join(dir, "repo"), { MISE_GLOBAL_CONFIG_FILE: global }, (_, seen) => {
        // As mise answers: the ceiling hides a parent-folder file, and an empty global config hides a global one.
        const listed = parentFolder
          ? seen["MISE_CEILING_PATHS"] === undefined || seen["MISE_GLOBAL_CONFIG_FILE"] === global
          : seen["MISE_GLOBAL_CONFIG_FILE"] === global;
        return listed ? [`jq (${global})`] : [];
      });
    expect(problem("/home/me/.config/mise/config.toml", true)).toContain(MISE_CEILING_FIX);
    const elsewhere = problem("/elsewhere/global.toml", false);
    expect(elsewhere).toContain("jq (/elsewhere/global.toml)");
    expect(elsewhere).not.toContain(MISE_CEILING_FIX);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// Every global source points into the temporary directory. HOME stays: mise and Bun keep their tools under it on Linux.
const env = (dir: string, file: string) => ({
  ...process.env,
  MISE_GLOBAL_CONFIG_FILE: file,
  MISE_CONFIG_DIR: join(dir, "config"),
  MISE_SYSTEM_CONFIG_FILE: join(dir, "empty.toml"),
});

// Real mise and the real tools check, with a fake global config: the developer's own is never read or written.
test("bootstrap fails with the fix when a global mise config pins latest, and passes with an empty one", async () => {
  const dir = await mkdtemp(join(tmpdir(), "metro-mise-global-"));
  try {
    const latest = join(dir, "latest.toml");
    const empty = join(dir, "empty.toml");
    const shadowed = join(dir, "shadowed.toml");
    await writeFile(latest, '[tools]\njq = "latest"\n');
    await writeFile(empty, "");
    // A global pin of a tool the repository pins is shadowed by mise.toml, so it is harmless.
    await writeFile(shadowed, '[tools]\nnode = "latest"\nbun = "latest"\n');
    // `bun run bootstrap` is the manual path after `mise install --locked`; it stops at the tools check.
    // It runs beside the two checks below, since mise starts slowly on a busy machine.
    const run = Bun.spawn([process.execPath, "run", "bootstrap"], {
      env: env(dir, latest),
      stdout: "ignore",
      stderr: "pipe",
    });
    const withEmpty = miseConfigProblem(resolve("."), env(dir, empty));
    const withShadowed = miseConfigProblem(resolve("."), env(dir, shadowed));
    const stderr = await new Response(run.stderr).text();
    expect(await run.exited).not.toBe(0);
    expect(stderr).toContain(`jq (${latest})`);
    expect(stderr).toContain(MISE_GLOBAL_FIX);

    expect(withEmpty).toBeUndefined();
    expect(withShadowed).toBeUndefined();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the tools check for dev, build, smoke and check:fast passes with a personal mise config", async () => {
  const manifest: unknown = JSON.parse(await readFile(resolve("package.json"), "utf8"));
  const scripts = isRecord(manifest) ? manifest["scripts"] : undefined;
  for (const name of ["dev", "build", "smoke", "check:fast"]) {
    const script = isRecord(scripts) ? scripts[name] : undefined;
    expect(
      typeof script === "string" && script.startsWith("bun run scripts/gates/tools.ts && "),
    ).toBe(true);
  }
  const dir = await mkdtemp(join(tmpdir(), "metro-mise-global-"));
  try {
    const latest = join(dir, "latest.toml");
    await writeFile(latest, '[tools]\njq = "latest"\n');
    const run = Bun.spawnSync([process.execPath, "run", "scripts/gates/tools.ts"], {
      env: env(dir, latest),
    });
    expect(run.stderr.toString()).not.toContain(MISE_GLOBAL_FIX);
    expect(run.exitCode).toBe(0);
    expect(run.stdout.toString()).toContain("Tools: Bun");
    // A mistyped flag fails visibly instead of silently skipping the check.
    const typo = Bun.spawnSync([process.execPath, "run", "scripts/gates/tools.ts", "--mise"], {
      env: env(dir, latest),
    });
    expect(typo.exitCode).not.toBe(0);
    expect(typo.stderr.toString()).toContain("Unknown tools.ts argument");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
