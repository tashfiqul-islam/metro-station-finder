/**
 * Claude Code Stop hook (planning#266): runs `bun run check:fast` through mise when the agent tries to
 * finish. On failure it exits 2, which keeps the agent working and hands it the output tail as the
 * reason (code.claude.com/docs/en/hooks, Stop decision control). When the agent is already continuing
 * because of this hook (`stop_hook_active`), a second failure exits 1 instead: the user sees it and
 * the agent stops, so a failure the agent cannot fix does not loop.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { isRecord } from "../lib/guards.ts";

const TAIL_LINES = 40;

/** Exit code for the hook: 0 lets the agent stop, 2 blocks it with the reason, 1 reports without blocking. */
export function stopExitCode(checkPassed: boolean, alreadyContinuing: boolean): 0 | 1 | 2 {
  if (checkPassed) return 0;
  return alreadyContinuing ? 1 : 2;
}

function main(input: string): number {
  const event: unknown = JSON.parse(input);
  const alreadyContinuing = isRecord(event) && event["stop_hook_active"] === true;
  const check = spawnSync("mise", ["exec", "--", "bun", "run", "check:fast"], {
    cwd: process.env["CLAUDE_PROJECT_DIR"] ?? process.cwd(),
    encoding: "utf8",
  });
  if (check.error !== undefined) {
    console.error("Stop hook: could not start `mise exec -- bun run check:fast`. Is mise on PATH?");
    return 1;
  }
  const code = stopExitCode(check.status === 0, alreadyContinuing);
  if (code !== 0) {
    const tail = `${check.stdout}${check.stderr}`.trimEnd().split(/\r?\n/u).slice(-TAIL_LINES);
    console.error(
      `bun run check:fast failed (exit ${String(check.status)}). Fix it before finishing:`,
    );
    console.error(tail.join("\n"));
  }
  return code;
}

if (import.meta.main) process.exitCode = main(readFileSync(0, "utf8"));
