import { copyFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { cleanGitEnv } from "../lib/git-env";
import {
  HOOK_INSTALL_COMMAND,
  REQUIRED_HOOKS,
  hookStatus,
  hookWarning,
  statusFromGit,
  type GitResult,
} from "./hooks-status";

// Empty global and system config keep a developer's own `hk install --global` from leaking in; CI is
// cleared so the suite behaves the same on a developer machine and on the runner.
const nothing = process.platform === "win32" ? "NUL" : "/dev/null";
const env = (extra: Record<string, string> = {}) => ({
  ...cleanGitEnv(),
  CI: "",
  HK_MISE: "0",
  GIT_CONFIG_GLOBAL: nothing,
  GIT_CONFIG_SYSTEM: nothing,
  ...extra,
});

function git(cwd: string, ...args: string[]) {
  const result = Bun.spawnSync(["git", ...args], { cwd, env: env() });
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
}

async function withRepository(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "metro-hooks-status-"));
  try {
    git(root, "init", "-b", "main");
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function configureAllHooks(root: string) {
  for (const hook of REQUIRED_HOOKS) git(root, "config", `hook.hk-${hook}.event`, hook);
}

/** Why the real `hk install --mise` test cannot run here, or undefined when it can. */
function realInstallSkipReason(): string | undefined {
  if (Bun.which("hk") === null) return "hk is not on PATH (run under `mise exec --`)";
  const version = /git version (\d+)\.(\d+)/u.exec(
    Bun.spawnSync(["git", "--version"]).stdout.toString(),
  );
  const [major, minor] = [Number(version?.[1]), Number(version?.[2])];
  if (!(major > 2 || (major === 2 && minor >= 54)))
    return `Git ${String(version?.[0])} is older than 2.54, which hk needs for config-based hooks`;
  return undefined;
}
const skipReason = realInstallSkipReason();
if (skipReason !== undefined) console.warn(`SKIPPED real hk install test: ${skipReason}`);

test("METRO-45 REQUIRED_HOOKS equals the hooks defined in hk.pkl", async () => {
  const pkl = await readFile(resolve("hk.pkl"), "utf8");
  const hooks = /^hooks \{\r?\n([\s\S]*?)^\}/mu.exec(pkl)?.[1] ?? "";
  const defined = [...hooks.matchAll(/^ {2}\["([a-z-]+)"\] \{/gmu)].map((match) => match[1]);
  expect(new Set(defined)).toEqual(new Set(REQUIRED_HOOKS));
  expect(defined.length).toBeGreaterThan(0);
  // METRO-134: the full chain is CI-only; no hook step may run it.
  expect(pkl).not.toContain('check = "bun run check"');
  expect(pkl).toContain('check = "bun run check:fast"');
});

test("METRO-45 a checkout without hooks names the exact install command; CI=true is silent; a missing git is unknown", async () => {
  await withRepository(async (root) => {
    expect(hookStatus(root, env())).toEqual({ state: "missing", hooks: [...REQUIRED_HOOKS] });
    expect(HOOK_INSTALL_COMMAND).toBe("mise exec -- hk install --mise");
    expect(hookWarning(root, env())).toContain(
      `(missing: pre-commit, commit-msg, pre-push). Commits and pushes skip the local gates; only CI will catch failures. Run: ${HOOK_INSTALL_COMMAND}`,
    );
    expect(hookWarning(root, env({ CI: "true" }))).toBeUndefined();
    // Bun resolves the binary from its own PATH, not the env option, so name a binary that does not exist.
    const missingGit = resolve(root, "no-such-git");
    expect(hookStatus(root, env(), missingGit).state).toBe("unknown");
    expect(hookWarning(root, env(), missingGit)).toContain(
      `Could not determine whether Git hooks are installed`,
    );
  });
});

// A named function, so the jest rules see its assertions as part of a test: they do not follow the curried
// `test.skipIf(...)(...)` form and would call the assertions standalone.
async function realInstallReportsNothing(): Promise<void> {
  await withRepository(async (root) => {
    await copyFile(resolve("hk.pkl"), join(root, "hk.pkl"));
    const install = Bun.spawnSync(["hk", "install", "--mise"], { cwd: root, env: env() });
    expect(install.stderr.toString() + install.stdout.toString()).not.toContain("PANIC");
    expect(install.exitCode).toBe(0);
    expect(hookStatus(root, env())).toEqual({ state: "ok" });
    expect(hookWarning(root, env())).toBeUndefined();
  });
}

test.skipIf(skipReason !== undefined)(
  "METRO-45 reports nothing after the documented hk install --mise",
  realInstallReportsNothing,
  60000,
);

test("METRO-45 outside a Git checkout there is nothing to install into, so no warning", async () => {
  const root = await mkdtemp(join(tmpdir(), "metro-hooks-nogit-"));
  try {
    const outside = env({ GIT_CEILING_DIRECTORIES: tmpdir() });
    expect(hookStatus(root, outside)).toEqual({ state: "no-repository" });
    expect(hookWarning(root, outside)).toBeUndefined();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

const answer = (exitCode: number, stderr = "", stdout = ""): GitResult => ({
  exitCode,
  stdout,
  stderr,
});
const inside = answer(0, "", ".git\n");
const neverRead = (): GitResult => {
  throw new Error("config must not be read when rev-parse already decided");
};
const all = REQUIRED_HOOKS.map((hook) => `hook.hk-${hook}.event ${hook}`).join("\n");

// METRO-92: rev-parse alone decides a missing git (-1), a non-repository (128) and a failure. Real Git exits 128
// for every config failure it can reach, so the "neither 0 nor 1" rule is proven over synthetic answers.
test.each([
  [answer(-1, " spawn failed \n"), neverRead, { state: "unknown", reason: "spawn failed" }],
  [answer(128, "fatal: not a git repository"), neverRead, { state: "no-repository" }],
  [answer(3, " odd failure \n"), neverRead, { state: "unknown", reason: "odd failure" }],
  [
    inside,
    () => answer(2, "  config exploded \n"),
    { state: "unknown", reason: "config exploded" },
  ],
  [
    inside,
    () => answer(128, "  config exploded \n"),
    { state: "unknown", reason: "config exploded" },
  ],
  [inside, () => answer(1, "ignored"), { state: "missing", hooks: [...REQUIRED_HOOKS] }],
  [inside, () => answer(0, "", all), { state: "ok" }],
  // Only hooks whose event matches their name count.
  [
    inside,
    () => answer(0, "", all.replace("pre-push.event pre-push", "pre-push.event post-commit")),
    { state: "missing", hooks: ["pre-push"] },
  ],
] as const)(
  "METRO-92 statusFromGit decides from Git's answers (%#)",
  (revParse, config, status) => {
    expect(statusFromGit(revParse, config)).toEqual(status);
  },
);

async function bootstrapOutput(cwd: string, extra: Record<string, string>) {
  const result = Bun.spawnSync([process.execPath, resolve("scripts/gates/tools.ts")], {
    cwd,
    env: { ...env(extra), PATH: process.env["PATH"] ?? "" },
  });
  return {
    exitCode: result.exitCode,
    output: result.stdout.toString() + result.stderr.toString(),
  };
}

test("METRO-45 bootstrap warns with the exact install command, once hooks exist it is silent", async () => {
  await withRepository(async (root) => {
    const warned = await bootstrapOutput(root, {});
    expect(warned.exitCode).toBe(0);
    expect(warned.output).toContain("Tools: Bun");
    expect(warned.output).toContain(`WARNING: Git hooks not installed`);
    expect(warned.output).toContain(`Run: ${HOOK_INSTALL_COMMAND}`);

    configureAllHooks(root);
    const quiet = await bootstrapOutput(root, {});
    expect(quiet.exitCode).toBe(0);
    expect(quiet.output).not.toContain("WARNING");
  });
}, 60000);
