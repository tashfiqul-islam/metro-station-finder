/**
 * Claude Code PreToolUse guard for the Bash and PowerShell tools (planning#266). The deny rules in
 * `.claude/settings.json` match by prefix, so `git -C . commit --no-verify`, `sh -c '...'` or
 * `$env:HK_SKIP_STEPS = 'x'` slip past them. This guard looks for the bypass text anywhere in the
 * command, case-insensitively. Exit 2 blocks the call and shows stderr to the agent; any other failure
 * blocks too, because the hook sets `onFailure: "block"` (code.claude.com/docs/en/hooks).
 */
import { readFileSync } from "node:fs";

import { isRecord } from "../lib/guards.ts";

const BYPASSES: readonly { readonly pattern: RegExp; readonly rule: string }[] = [
  { pattern: /HK_SKIP_STEPS/iu, rule: "HK_SKIP_STEPS is the owner's exception, never an agent's" },
  { pattern: /core\.hookspath/iu, rule: "never redirect Git hooks (core.hooksPath)" },
  // Git accepts any unambiguous prefix of a long option; `--no-veri` is the shortest that is not `--no-verbose`.
  { pattern: /--no-veri/iu, rule: "never skip Git hooks (--no-verify)" },
];

/** The hard rule a shell command would break, or undefined when it names no hook bypass. */
export function bypassReason(command: string): string | undefined {
  return BYPASSES.find(({ pattern }) => pattern.test(command))?.rule;
}

/** Reads the PreToolUse input and returns the exit code: 0 lets the call continue, 2 blocks it. */
export function guardMain(input: string): number {
  const event: unknown = JSON.parse(input);
  const toolInput = isRecord(event) ? event["tool_input"] : undefined;
  const command = isRecord(toolInput) ? toolInput["command"] : undefined;
  if (typeof command !== "string") throw new Error("PreToolUse input has no tool_input.command");
  const reason = bypassReason(command);
  if (reason === undefined) return 0;
  console.error(`Blocked by the bypass guard (planning#266): ${reason}. See AGENTS.md hard rules.`);
  return 2;
}

if (import.meta.main) process.exitCode = guardMain(readFileSync(0, "utf8"));
