import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

import { emptyMiseConfig, miseConfigProblem } from "./mise-config";

/**
 * `bun run setup`: the per-worktree setup, in order, stopping at the first failure; safe to run again. It empties the
 * global mise config and stops mise at the parent folder, because a personal config that pins `latest` makes
 * `mise install --locked` fail.
 */
export const SETUP_STEPS: readonly (readonly string[])[] = [
  ["mise", "install", "--locked"],
  ["mise", "exec", "--", "bun", "run", "bootstrap"],
  ["mise", "exec", "--", "hk", "install", "--mise"],
];

export interface RunResult {
  readonly status: number | null;
  readonly signal?: string | null;
  readonly error?: Error | undefined;
}

export interface Deps {
  readonly run: (
    argv: readonly string[],
    cwd: string,
    env: Readonly<Record<string, string | undefined>>,
  ) => RunResult;
  readonly emptyMiseConfig: (cwd: string) => string;
  readonly miseProblem: (
    cwd: string,
    env: Readonly<Record<string, string | undefined>>,
  ) => string | undefined;
  readonly log: (line: string) => void;
  readonly error: (line: string) => void;
}

const realDeps: Deps = {
  run(argv, cwd, env) {
    const [program, ...args] = argv;
    const result = spawnSync(program ?? "", args, { cwd, env, stdio: "inherit" });
    return { status: result.status, signal: result.signal, error: result.error };
  },
  emptyMiseConfig,
  miseProblem: miseConfigProblem,
  log: (line) => console.log(line),
  error: (line) => console.error(line),
};

/** Returns the exit code: the failing step's, 127 when a step cannot start, 1 when one is killed. */
export function setupMain(
  env: Readonly<Record<string, string | undefined>>,
  overrides: Partial<Deps> = {},
  cwd: string = process.cwd(),
): number {
  const deps: Deps = { ...realDeps, ...overrides };
  const parent = resolve(cwd, "..");
  const stepEnv = {
    ...env,
    MISE_GLOBAL_CONFIG_FILE: deps.emptyMiseConfig(cwd),
    // A checkout at a drive or filesystem root has no parent folder to stop at.
    ...(parent === resolve(cwd) ? {} : { MISE_CEILING_PATHS: parent }),
  };
  // Before step 1, so a config that remains gets the fix and not the bare `mise install --locked` error.
  const problem = deps.miseProblem(cwd, stepEnv);
  if (problem !== undefined) {
    deps.error(`setup: ${problem}`);
    return 1;
  }
  for (const [index, step] of SETUP_STEPS.entries()) {
    const label = `step ${String(index + 1)} of ${String(SETUP_STEPS.length)}: ${step.join(" ")}`;
    deps.log(`setup: ${label}`);
    const result = deps.run(step, cwd, stepEnv);
    // The spawn error text is not printed: it can carry local paths.
    if (result.error) {
      deps.error(`setup: could not start ${label}. Is mise installed and on PATH?`);
      return 127;
    }
    if (result.status === null) {
      deps.error(`setup: ${label} was stopped by ${result.signal ?? "an unknown signal"}`);
      return 1;
    }
    if (result.status !== 0) {
      deps.error(`setup: ${label} failed (exit ${String(result.status)})`);
      return result.status;
    }
  }
  deps.log("setup: done");
  return 0;
}

if (import.meta.main) process.exitCode = setupMain(process.env);
