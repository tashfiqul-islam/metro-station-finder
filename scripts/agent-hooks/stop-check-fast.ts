/**
 * Claude Code Stop hook (planning#266): runs `bun run check:fast` through mise when the agent tries to
 * finish. On failure it exits 2, which keeps the agent working and hands it the output tail as the
 * reason (code.claude.com/docs/en/hooks, Stop decision control). When the agent is already continuing
 * because of this hook (`stop_hook_active`), a second failure exits 1 instead: the user sees it and
 * the agent stops, so a failure the agent cannot fix does not loop.
 */
import { spawnSync } from "node:child_process";

import { isRecord } from "../lib/guards.ts";
import { nodePinProblem, pinnedNode } from "./node-pin.ts";

const TAIL_LINES = 40;
// check:fast prints a few kilobytes; 64 MiB leaves ENOBUFS only for a runaway.
const MAX_BUFFER = 64 * 1024 * 1024;

/** What one check:fast run produced. `errorCode` is the spawn error's code, never its message. */
export interface CheckRun {
  readonly status: number | null;
  readonly signal: string | null;
  readonly errorCode: string | undefined;
  readonly output: string;
}

/** Exit code and stderr lines for the hook: 0 lets the agent stop, 2 blocks it, 1 reports only. */
export function stopDecision(
  run: CheckRun,
  alreadyContinuing: boolean,
): { code: 0 | 1 | 2; lines: string[] } {
  if (run.errorCode !== undefined && run.errorCode !== "ENOBUFS")
    return {
      code: 1,
      lines: [`Stop hook: could not start mise exec -- bun run check:fast (${run.errorCode}).`],
    };
  if (run.errorCode === undefined && run.signal === null && run.status === 0)
    return { code: 0, lines: [] };
  const how =
    run.errorCode === "ENOBUFS"
      ? "output over the buffer"
      : run.signal === null
        ? `exit ${String(run.status)}`
        : `killed by ${run.signal}`;
  return {
    code: alreadyContinuing ? 1 : 2,
    lines: [
      `check:fast failed (${how}). Report it; fix it only if your task allows edits.`,
      ...run.output.trimEnd().split(/\r?\n/u).slice(-TAIL_LINES),
    ],
  };
}

/** Runs the check and keeps only the spawn error's code. The command is a seam so tests spawn a cheap stand-in. */
export function runCheck(
  command = "mise",
  args: readonly string[] = ["exec", "--", "bun", "run", "check:fast"],
): CheckRun {
  const check = spawnSync(command, args, {
    cwd: process.env["CLAUDE_PROJECT_DIR"] ?? process.cwd(),
    encoding: "utf8",
    maxBuffer: MAX_BUFFER,
  });
  const error: NodeJS.ErrnoException | undefined = check.error;
  return {
    status: check.status,
    signal: check.signal,
    errorCode: error === undefined ? undefined : (error.code ?? "UNKNOWN"),
    output: `${check.stdout ?? ""}${check.stderr ?? ""}`,
  };
}

/**
 * Reads the Stop input and returns the exit code. A Node other than the pinned one reports without
 * blocking (exit 1): blocking would loop, since a retry runs on the same wrong Node.
 */
export function stopMain(
  input: string,
  nodeVersion: string,
  pinned = pinnedNode(),
  run: () => CheckRun = runCheck,
): number {
  const pinProblem = nodePinProblem(nodeVersion, pinned);
  if (pinProblem !== undefined) {
    console.error(pinProblem);
    return 1;
  }
  const event: unknown = JSON.parse(input);
  const { code, lines } = stopDecision(
    run(),
    isRecord(event) && event["stop_hook_active"] === true,
  );
  if (lines.length > 0) console.error(lines.join("\n"));
  return code;
}
