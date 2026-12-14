import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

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

const env = (file: string) => ({ ...process.env, MISE_GLOBAL_CONFIG_FILE: file });

// Real mise and the real tools check, with a fake global config in a temporary directory: the developer's own
// global config is replaced for these runs through MISE_GLOBAL_CONFIG_FILE, never read or written.
test("planning#223 the tools check fails with the fix when a global mise config pins latest, and passes with an empty one", async () => {
  const dir = await mkdtemp(join(tmpdir(), "metro-mise-global-"));
  try {
    const latest = join(dir, "latest.toml");
    const empty = join(dir, "empty.toml");
    await writeFile(latest, '[tools]\njq = "latest"\n');
    await writeFile(empty, "");
    const run = Bun.spawnSync([process.execPath, "run", "scripts/gates/tools.ts"], {
      env: env(latest),
    });
    const stderr = run.stderr.toString();
    expect(run.exitCode).not.toBe(0);
    expect(stderr).toContain(`jq (${latest})`);
    expect(stderr).toContain(MISE_GLOBAL_FIX);

    expect(miseConfigProblem(resolve("."), env(latest))).toContain(MISE_GLOBAL_FIX);
    expect(miseConfigProblem(resolve("."), env(empty))).toBeUndefined();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
