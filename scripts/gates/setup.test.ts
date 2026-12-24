import { cpSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { isRecord } from "../lib/guards";
import {
  emptyMiseConfig,
  foreignMiseTools,
  MISE_CEILING_FIX,
  MISE_GLOBAL_FIX,
  miseConfigProblem,
  parseMiseConfigs,
} from "./mise-config";
import { setupMain, type Deps, type RunResult } from "./setup";

type Env = Readonly<Record<string, string | undefined>>;

function harness(results: readonly RunResult[] = []) {
  const calls: { argv: readonly string[]; cwd: string; env: Env }[] = [];
  const errors: string[] = [];
  const overrides: Partial<Deps> = {
    run(argv, cwd, env) {
      calls.push({ argv, cwd, env });
      return results[calls.length - 1] ?? { status: 0 };
    },
    emptyMiseConfig: () => "/scratch/empty.toml",
    miseProblem: () => {},
    log: () => {},
    error: (line) => errors.push(line),
  };
  return { calls, errors, overrides };
}

test("`bun run setup` runs the three steps in order, in the checkout, with the global mise config emptied", async () => {
  const manifest: unknown = JSON.parse(await readFile(resolve("package.json"), "utf8"));
  const scripts = isRecord(manifest) ? manifest["scripts"] : undefined;
  expect(isRecord(scripts) ? scripts["setup"] : undefined).toBe("bun run scripts/gates/setup.ts");
  const { calls, overrides } = harness();
  const env = { MISE_GLOBAL_CONFIG_FILE: "/home/me/global.toml", KEEP: "1" };
  expect(setupMain(env, overrides, "/repo")).toBe(0);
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

test.each([
  [
    [{ status: 0 }, { status: 3 }],
    3,
    2,
    "step 2 of 3: mise exec -- bun run bootstrap failed (exit 3)",
  ],
  // The spawn error text is not printed: it can carry local paths.
  [
    [{ status: null, error: new Error("C:/secret/path") }],
    127,
    1,
    "could not start step 1 of 3: mise install --locked.",
  ],
  [[{ status: null, signal: "SIGKILL" }], 1, 1, "stopped by SIGKILL"],
] as const)(
  "a failing, unstartable or killed step stops setup visibly (%#)",
  (results, code, steps, message) => {
    const { calls, errors, overrides } = harness(results);
    expect(setupMain({}, overrides, "/repo")).toBe(code);
    expect(calls).toHaveLength(steps);
    expect(errors.join("\n")).toContain(message);
    expect(errors.join("\n")).not.toContain("secret");
  },
);

test("the empty mise config is created once inside .local, and emptied if someone fills it", async () => {
  const root = await mkdtemp(join(tmpdir(), "metro-setup-"));
  try {
    const path = emptyMiseConfig(root);
    expect(path).toBe(join(root, ".local", "mise-global-empty.toml"));
    const first = (await stat(path)).mtimeMs;
    expect(emptyMiseConfig(root)).toBe(path);
    expect((await stat(path)).mtimeMs).toBe(first);
    await writeFile(path, 'tools = { go = "latest" }\n');
    expect(emptyMiseConfig(root)).toBe(path);
    expect(await readFile(path, "utf8")).toBe("");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the real runner and console report a program that does not exist", () => {
  const lines: string[] = [];
  const log = jest
    .spyOn(console, "log")
    .mockImplementation((line: string) => void lines.push(line));
  const error = jest
    .spyOn(console, "error")
    .mockImplementation((line: string) => void lines.push(line));
  try {
    const deps: Partial<Deps> = {
      emptyMiseConfig: () => "/scratch/empty.toml",
      miseProblem: () => {},
    };
    expect(setupMain({ PATH: "" }, deps, process.cwd())).toBe(127);
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
  expect(lines).toEqual([
    "setup: step 1 of 3: mise install --locked",
    "setup: could not start step 1 of 3: mise install --locked. Is mise installed and on PATH?",
  ]);
});

test("a checkout at a filesystem root gets no ceiling, since it has no parent folder", () => {
  const { calls, overrides } = harness();
  expect(setupMain({}, overrides, resolve("/"))).toBe(0);
  for (const call of calls) expect(call.env).not.toHaveProperty("MISE_CEILING_PATHS");
});

// Real mise in a fake checkout below a parent-folder config that pins latest. Every mise directory points into the
// temporary directory, and `--dry-run` checks the locked resolution without downloading. mise starts slowly on a busy
// machine, so the test starts it only four times, all at once.
test("setup's environment ignores a parent-folder mise config, and the tools check names the fix without it", async () => {
  const dir = await mkdtemp(join(tmpdir(), "metro-mise-ceiling-"));
  try {
    const parent = join(dir, "parent");
    const checkout = join(parent, "checkout");
    const parentConfigs = [
      join(parent, "mise.toml"),
      join(parent, ".config", "mise", "config.toml"),
    ];
    await mkdir(join(parent, ".config", "mise"), { recursive: true });
    await mkdir(checkout);
    for (const file of parentConfigs) await writeFile(file, '[tools]\njq = "latest"\n');
    // Not the async `cp`: on a busy machine Bun takes seconds over these three small files.
    for (const file of ["mise.toml", "mise.lock", ".mise"])
      cpSync(resolve(file), join(checkout, file), { recursive: true });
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
    const withoutCeiling = { ...stepEnv, MISE_CEILING_PATHS: dir };

    const mise = async (env: Env, ...args: string[]) => {
      const run = Bun.spawn(["mise", ...args], { cwd: checkout, env, stderr: "ignore" });
      const stdout = await new Response(run.stdout).text();
      return { exitCode: await run.exited, stdout };
    };
    const install = ["install", "--locked", "--dry-run"];
    const [ceiled, uncapped, ceiledInstall, uncappedInstall] = await Promise.all([
      mise(stepEnv, "config", "ls", "--json"),
      mise(withoutCeiling, "config", "ls", "--json"),
      mise(stepEnv, ...install),
      mise(withoutCeiling, ...install),
    ]);
    const list = (root: string, env: Env) =>
      foreignMiseTools(
        root,
        parseMiseConfigs(
          JSON.parse((env["MISE_CEILING_PATHS"] === parent ? ceiled : uncapped).stdout),
        ),
      );

    expect(miseConfigProblem(checkout, stepEnv, list)).toBeUndefined();
    expect(ceiledInstall.exitCode).toBe(0);
    const problem = miseConfigProblem(checkout, withoutCeiling, list);
    // mise prints the nested path with forward slashes on every platform.
    for (const file of parentConfigs)
      expect(problem?.replaceAll("\\", "/")).toContain(`jq (${file.replaceAll("\\", "/")})`);
    expect(problem).toContain(MISE_CEILING_FIX);
    expect(problem).toContain("MISE_CEILING_PATHS");
    expect(uncappedInstall.exitCode).toBe(1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// A system config survives setup's emptied global config, so setup must stop before step 1 with the fix.
test("setup fails with the fix before step 1 when a mise config it does not replace adds a tool", async () => {
  const dir = await mkdtemp(join(tmpdir(), "metro-setup-mise-"));
  try {
    const system = join(dir, "system.toml");
    await writeFile(system, '[tools]\njq = "latest"\n');
    const { calls, errors, overrides } = harness();
    const env = {
      ...process.env,
      MISE_SYSTEM_CONFIG_FILE: system,
      MISE_CONFIG_DIR: join(dir, "config"),
    };
    const code = setupMain(
      env,
      { ...overrides, emptyMiseConfig, miseProblem: miseConfigProblem },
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
