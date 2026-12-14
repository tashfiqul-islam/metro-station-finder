import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { isRecord } from "../lib/guards";
import { MISE_CEILING_FIX, miseConfigProblem } from "./mise-config";
import { emptyMiseConfig, setupMain, type Deps, type RunResult } from "./setup";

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
      { emptyMiseConfig: () => "/scratch/empty.toml" },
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

// Real mise in a fake checkout below a fake parent-folder config that pins latest. The search stops below `dir`
// throughout, so no config above the temporary directory (such as the developer's own) is read.
test("planning#232 setup's environment ignores a parent-folder mise config, and the tools check names the fix without it", async () => {
  const dir = await mkdtemp(join(tmpdir(), "metro-mise-ceiling-"));
  try {
    const parent = join(dir, "parent");
    const checkout = join(parent, "checkout");
    await mkdir(checkout, { recursive: true });
    await writeFile(join(parent, "mise.toml"), '[tools]\njq = "latest"\n');
    for (const file of ["mise.toml", "mise.lock", ".mise"])
      await cp(resolve(file), join(checkout, file), { recursive: true });
    const base = {
      ...process.env,
      MISE_CEILING_PATHS: dir,
      MISE_TRUSTED_CONFIG_PATHS: dir,
      MISE_SYSTEM_CONFIG_FILE: join(dir, "empty.toml"),
    };
    const { calls, overrides } = harness();
    expect(setupMain(base, { ...overrides, emptyMiseConfig }, checkout)).toBe(0);
    const stepEnv = calls[0]?.env ?? {};
    expect(stepEnv["MISE_CEILING_PATHS"]).toBe(parent);
    const install = (env: Readonly<Record<string, string | undefined>>) =>
      Bun.spawnSync(["mise", "install", "--locked"], { cwd: checkout, env }).exitCode;

    expect(miseConfigProblem(checkout, stepEnv)).toBeUndefined();
    expect(install(stepEnv)).toBe(0);

    const withoutCeiling = { ...stepEnv, MISE_CEILING_PATHS: dir };
    const problem = miseConfigProblem(checkout, withoutCeiling);
    expect(problem).toContain(`jq (${join(parent, "mise.toml")})`);
    expect(problem).toContain(MISE_CEILING_FIX);
    expect(problem).toContain("MISE_CEILING_PATHS");
    expect(install(withoutCeiling)).not.toBe(0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
