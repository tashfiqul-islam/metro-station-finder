import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { isRecord } from "../lib/guards";
import {
  foreignMiseTools,
  MISE_GLOBAL_FIX,
  miseConfigProblem,
  parseMiseConfigs,
} from "./mise-config";

const ROOT = resolve("/work/repo");
const repo = { path: join(ROOT, "mise.toml"), tools: ["bun", "node"], override: false };

test("planning#223 a tool that only a config outside the repository requests is reported with its file", () => {
  const global = {
    path: resolve("/home/me/.config/mise/config.toml"),
    tools: ["node", "go"],
    override: false,
  };
  expect(foreignMiseTools(ROOT, [repo, global])).toEqual([`go (${global.path})`]);
});

test("planning#223 a repository pin repeated by a parent checkout is harmless; an override file outside is not", () => {
  const parent = { path: resolve("/work/mise.toml"), tools: ["bun", "node"], override: false };
  expect(foreignMiseTools(ROOT, [repo, parent])).toEqual([]);
  const forced = {
    path: resolve("/home/me/.config/mise/config.override.toml"),
    tools: ["node"],
    override: true,
  };
  expect(foreignMiseTools(ROOT, [repo, forced])).toEqual([`node (${forced.path})`]);
});

test("planning#223 an unexpected mise config ls shape fails visibly", () => {
  expect(() => parseMiseConfigs({})).toThrow("did not return an array");
  expect(() => parseMiseConfigs([{ path: "x", tools: [1], override: false }])).toThrow(
    "without path, tools and override",
  );
  expect(parseMiseConfigs([repo])).toEqual([repo]);
});

test("planning#223 a missing mise fails with setup advice and no spawn error text", () => {
  expect(miseConfigProblem(resolve("."), { PATH: "" })).toBe(
    "`mise config ls --json` failed. Is mise installed and on PATH? Run the documented mise setup.",
  );
});

// Every global source points into the temporary directory: the global file, the global config directory and the
// system config. HOME stays: mise and Bun keep their installed tools under it on Linux.
const env = (dir: string, file: string) => ({
  ...process.env,
  MISE_GLOBAL_CONFIG_FILE: file,
  MISE_CONFIG_DIR: join(dir, "config"),
  MISE_SYSTEM_CONFIG_FILE: join(dir, "empty.toml"),
});

// Real mise and the real tools check, with a fake global config in a temporary directory: the developer's own
// global config is replaced for these runs through MISE_GLOBAL_CONFIG_FILE, never read or written.
test("planning#223 planning#239 bootstrap fails with the fix when a global mise config pins latest, and passes with an empty one", async () => {
  const dir = await mkdtemp(join(tmpdir(), "metro-mise-global-"));
  try {
    const latest = join(dir, "latest.toml");
    const empty = join(dir, "empty.toml");
    const shadowed = join(dir, "shadowed.toml");
    await writeFile(latest, '[tools]\njq = "latest"\n');
    await writeFile(empty, "");
    // `bun run bootstrap` is the manual path after `mise install --locked`; it stops at the tools check.
    const run = Bun.spawnSync([process.execPath, "run", "bootstrap"], { env: env(dir, latest) });
    const stderr = run.stderr.toString();
    expect(run.exitCode).not.toBe(0);
    expect(stderr).toContain(`jq (${latest})`);
    expect(stderr).toContain(MISE_GLOBAL_FIX);

    expect(miseConfigProblem(resolve("."), env(dir, latest))).toContain(MISE_GLOBAL_FIX);
    expect(miseConfigProblem(resolve("."), env(dir, empty))).toBeUndefined();
    // A global latest pin of a tool the repository pins is shadowed by mise.toml: `mise install --locked` still passes.
    await writeFile(shadowed, '[tools]\nnode = "latest"\nbun = "latest"\n');
    expect(miseConfigProblem(resolve("."), env(dir, shadowed))).toBeUndefined();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("planning#239 the tools check for dev, build, smoke, smoke:live and check:fast passes with a personal mise config", async () => {
  const manifest: unknown = JSON.parse(await readFile(resolve("package.json"), "utf8"));
  const scripts = isRecord(manifest) ? manifest["scripts"] : undefined;
  for (const name of ["dev", "build", "smoke", "smoke:live", "check:fast"]) {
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
