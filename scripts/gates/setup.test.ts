import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { isRecord } from "../lib/guards";
import {
  emptyMiseConfig,
  MISE_CEILING_FIX,
  MISE_GLOBAL_FIX,
  miseConfigProblem,
} from "./mise-config";
import { setupMain, type Deps, type RunResult } from "./setup";

type Call = {
  argv: readonly string[];
  cwd: string;
  env: Readonly<Record<string, string | undefined>>;
};

function harness(results: readonly RunResult[] = []) {
  const calls: Call[] = [];
  const out: string[] = [];
  const errors: string[] = [];
  const overrides: Partial<Deps> = {
    run(argv, cwd, env) {
      calls.push({ argv, cwd, env });
      return results[calls.length - 1] ?? { status: 0 };
    },
    emptyMiseConfig: () => "/scratch/empty.toml",
    miseProblem: () => {},
    log: (line) => out.push(line),
    error: (line) => errors.push(line),
  };
  return { calls, out, errors, overrides };
}

test("planning#210 package.json exposes one setup command", async () => {
  const manifest: unknown = JSON.parse(await readFile(resolve("package.json"), "utf8"));
  const scripts = isRecord(manifest) ? manifest["scripts"] : undefined;
  expect(isRecord(scripts) ? scripts["setup"] : undefined).toBe("bun run scripts/gates/setup.ts");
});

test("planning#210 runs the documented three steps in order, in the checkout, with the global mise config emptied", () => {
  const { calls, overrides } = harness();
  const code = setupMain(
    { MISE_GLOBAL_CONFIG_FILE: "/home/me/global.toml", KEEP: "1" },
    overrides,
    "/repo",
  );
  expect(code).toBe(0);
  expect(calls.map((call) => call.argv.join(" "))).toEqual([
    "mise install --locked",
    "mise exec -- bun run bootstrap",
    "mise exec -- hk install --mise",
  ]);
  for (const call of calls) {
    expect(call.cwd).toBe("/repo");
    expect(call.env["MISE_GLOBAL_CONFIG_FILE"]).toBe("/scratch/empty.toml");
    expect(call.env["MISE_CEILING_PATHS"]).toBe(resolve("/repo", ".."));
    expect(call.env["KEEP"]).toBe("1");
  }
});

test("planning#210 stops at the first failing step with its exit code and names it", () => {
  const { calls, errors, overrides } = harness([{ status: 0 }, { status: 3 }]);
  expect(setupMain({}, overrides, "/repo")).toBe(3);
  expect(calls).toHaveLength(2);
  expect(errors.join("\n")).toContain(
    "setup: step 2 of 3: mise exec -- bun run bootstrap failed (exit 3)",
  );
});

test("planning#210 a step that cannot start or is killed fails visibly without error text", () => {
  const start = harness([{ status: null, error: new Error("C:/secret/path ENOENT") }]);
  expect(setupMain({}, start.overrides, "/repo")).toBe(127);
  expect(start.calls).toHaveLength(1);
  expect(start.errors.join("\n")).toContain(
    "setup: could not start step 1 of 3: mise install --locked.",
  );
  expect(start.errors.join("\n")).not.toContain("secret");

  const killed = harness([{ status: null, signal: "SIGKILL" }]);
  expect(setupMain({}, killed.overrides, "/repo")).toBe(1);
  expect(killed.errors.join("\n")).toContain("stopped by SIGKILL");
});

test("planning#210 the empty mise config is created once inside .local and left alone after", async () => {
  const root = await mkdtemp(join(tmpdir(), "metro-setup-"));
  try {
    const path = emptyMiseConfig(root);
    expect(path).toBe(join(root, ".local", "mise-global-empty.toml"));
    expect(await readFile(path, "utf8")).toBe("");
    const first = (await stat(path)).mtimeMs;
    expect(emptyMiseConfig(root)).toBe(path);
    expect((await stat(path)).mtimeMs).toBe(first);
    // A file someone filled with global-looking config is emptied, so it cannot pin tools again.
    await writeFile(path, 'tools = { go = "latest" }\n');
    expect(emptyMiseConfig(root)).toBe(path);
    expect(await readFile(path, "utf8")).toBe("");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("planning#210 the real runner and console report a program that does not exist", () => {
  const { log, error } = console;
  const lines: string[] = [];
  console.log = (line: string) => lines.push(line);
  console.error = (line: string) => lines.push(line);
  try {
    const real = setupMain(
      { PATH: "" },
      { emptyMiseConfig: () => "/scratch/empty.toml", miseProblem: () => {} },
      process.cwd(),
    );
    expect(real).toBe(127);
  } finally {
    console.log = log;
    console.error = error;
  }
  expect(lines).toEqual([
    "setup: step 1 of 3: mise install --locked",
    "setup: could not start step 1 of 3: mise install --locked. Is mise installed and on PATH?",
  ]);
});

test("planning#232 a checkout at a filesystem root gets no ceiling, since it has no parent folder", () => {
  const { calls, overrides } = harness();
  const top = resolve("/");
  expect(setupMain({}, overrides, top)).toBe(0);
  for (const call of calls) expect(call.env).not.toHaveProperty("MISE_CEILING_PATHS");
});

// Real mise in a fake checkout below a fake parent-folder config that pins latest. Every mise directory and config
// source points into the temporary directory and the search stops below it, so the developer's own config and
// tool store are never read. `--dry-run` checks the locked resolution without downloading: it passes offline.
test("planning#232 setup's environment ignores a parent-folder mise config, and the tools check names the fix without it", async () => {
  const dir = await mkdtemp(join(tmpdir(), "metro-mise-ceiling-"));
  try {
    const parent = join(dir, "parent");
    const checkout = join(parent, "checkout");
    await mkdir(join(parent, ".config", "mise"), { recursive: true });
    await mkdir(checkout);
    await writeFile(join(parent, "mise.toml"), '[tools]\njq = "latest"\n');
    for (const file of ["mise.toml", "mise.lock", ".mise"])
      await cp(resolve(file), join(checkout, file), { recursive: true });
    const base: Record<string, string | undefined> = {
      ...process.env,
      MISE_CEILING_PATHS: dir,
      MISE_TRUSTED_CONFIG_PATHS: dir,
      MISE_SYSTEM_CONFIG_FILE: join(dir, "empty.toml"),
      MISE_CONFIG_DIR: join(dir, "config"),
      MISE_DATA_DIR: join(dir, "data"),
      MISE_CACHE_DIR: join(dir, "cache"),
      MISE_STATE_DIR: join(dir, "state"),
    };
    delete base["MISE_ENV"];
    const { calls, overrides } = harness();
    expect(setupMain(base, { ...overrides, emptyMiseConfig }, checkout)).toBe(0);
    const stepEnv = calls[0]?.env ?? {};
    expect(stepEnv["MISE_CEILING_PATHS"]).toBe(parent);
    const install = (env: Readonly<Record<string, string | undefined>>) =>
      Bun.spawnSync(["mise", "install", "--locked", "--dry-run"], { cwd: checkout, env }).exitCode;

    expect(miseConfigProblem(checkout, stepEnv)).toBeUndefined();
    expect(install(stepEnv)).toBe(0);

    const withoutCeiling = { ...stepEnv, MISE_CEILING_PATHS: dir };
    const problem = miseConfigProblem(checkout, withoutCeiling);
    expect(problem).toContain(`jq (${join(parent, "mise.toml")})`);
    expect(problem).toContain(MISE_CEILING_FIX);
    expect(problem).toContain("MISE_CEILING_PATHS");
    expect(install(withoutCeiling)).not.toBe(0);

    // A global config file that is also a parent-folder config (~/.config/mise/config.toml for a checkout under
    // home) gets the ceiling fix on the first run; a global file outside the parent folders does not.
    await rm(join(parent, "mise.toml"));
    const homeGlobal = join(parent, ".config", "mise", "config.toml");
    const otherGlobal = join(dir, "global.toml");
    await writeFile(homeGlobal, '[tools]\njq = "latest"\n');
    await writeFile(otherGlobal, '[tools]\njq = "latest"\n');
    expect(
      miseConfigProblem(checkout, { ...withoutCeiling, MISE_GLOBAL_CONFIG_FILE: homeGlobal }),
    ).toContain(MISE_CEILING_FIX);
    await rm(homeGlobal);
    const plainGlobal = miseConfigProblem(checkout, {
      ...withoutCeiling,
      MISE_GLOBAL_CONFIG_FILE: otherGlobal,
    });
    expect(plainGlobal).toContain(`jq (${otherGlobal})`);
    expect(plainGlobal).not.toContain(MISE_CEILING_FIX);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// Real mise with a fake config in a temporary directory. A system config survives setup's emptied global config and
// ceiling, so `mise install --locked` would fail on it: setup must stop before step 1 with the fix instead.
test("planning#239 setup fails with the fix before step 1 when a mise config it does not replace adds a tool", async () => {
  const dir = await mkdtemp(join(tmpdir(), "metro-setup-mise-"));
  try {
    const system = join(dir, "system.toml");
    const empty = join(dir, "empty.toml");
    await writeFile(system, '[tools]\njq = "latest"\n');
    await writeFile(empty, "");
    const { calls, errors, overrides } = harness();
    const env = {
      ...process.env,
      MISE_SYSTEM_CONFIG_FILE: system,
      MISE_CONFIG_DIR: join(dir, "config"),
    };
    const code = setupMain(
      env,
      { ...overrides, emptyMiseConfig: () => empty, miseProblem: miseConfigProblem },
      resolve("."),
    );
    expect(code).toBe(1);
    expect(calls).toHaveLength(0);
    expect(errors.join("\n")).toContain(`jq (${system})`);
    expect(errors.join("\n")).toContain(MISE_GLOBAL_FIX);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
