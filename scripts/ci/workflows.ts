import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { unnamedSteps } from "./workflow-steps.ts";

/**
 * Lints GitHub workflow files with the mise-pinned actionlint (syntax and expressions) and zizmor
 * (unpinned actions, template injection, excessive permissions). zizmor runs offline so the result
 * depends only on the files, never on network state or a token. actionlint runs shellcheck on `run:`
 * scripts only when the binary is on PATH and skips them silently otherwise, so a missing shellcheck
 * fails here instead of weakening the check (METRO-182).
 */
export function lintWorkflows(
  directory: string,
  env: NodeJS.ProcessEnv = process.env,
): { ok: boolean; output: string } {
  for (const tool of ["actionlint", "shellcheck", "zizmor"] as const) {
    const probe = spawnSync(tool, ["--version"], { encoding: "utf8", env, shell: false });
    if (probe.error || probe.status !== 0)
      return {
        ok: false,
        output: `${tool} is not installed or does not run: run \`mise install --locked\``,
      };
  }
  const files = readdirSync(directory)
    .filter((name) => /\.ya?ml$/u.test(name))
    .map((name) => join(directory, name));
  if (!files.length) return { ok: false, output: `No workflow files in ${directory}` };
  let output = "";
  let ok = true;
  for (const [command, args] of [
    ["actionlint", ["-no-color", ...files]],
    [
      "zizmor",
      [
        "--offline",
        "--quiet",
        "--no-config",
        "--persona",
        "pedantic",
        "--min-severity",
        "low",
        ...files,
      ],
    ],
  ] as const) {
    const result = spawnSync(command, args, { encoding: "utf8", env, shell: false });
    if (result.error) throw result.error;
    output += `${result.stdout}${result.stderr}`;
    if (result.status !== 0) ok = false;
  }
  for (const file of files) {
    for (const step of unnamedSteps(readFileSync(file, "utf8"))) {
      output += `${file}: step without a name (${step})\n`;
      ok = false;
    }
  }
  // Tool chatter on success ("No findings to report") is not signal.
  return { ok, output: ok ? "" : output };
}

/** Process entry: lints the directory in the first argument (default .github/workflows) and sets the exit code. */
export function workflowsMain(args: readonly string[]): void {
  const result = lintWorkflows(resolve(args[0] ?? ".github/workflows"));
  if (result.output.trim()) console.error(result.output.trim());
  if (!result.ok) process.exitCode = 1;
}

if (import.meta.main) workflowsMain(process.argv.slice(2));
