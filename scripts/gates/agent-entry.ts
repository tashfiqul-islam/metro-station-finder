import { spawnSync } from "node:child_process";
import { lstatSync, readlinkSync } from "node:fs";
import { join } from "node:path";

import { cleanGitEnv } from "../lib/git-env";

/** The one fixed message for a broken agent entry point (planning#210). Never built from error text. */
export const AGENT_ENTRY_FIX =
  "CLAUDE.md is not a symlink to AGENTS.md. Run `git config core.symlinks true`, then `git checkout -- CLAUDE.md`. On Windows, turn on Developer Mode first so Git may create symlinks.";

export type AgentEntry =
  | { kind: "symlink"; target: string }
  | { kind: "file" }
  | { kind: "missing" };

/** What `CLAUDE.md` is on disk: a default Windows clone turns the committed link into a text file. */
export function readAgentEntry(root: string): AgentEntry {
  const path = join(root, "CLAUDE.md");
  let isLink: boolean;
  try {
    isLink = lstatSync(path).isSymbolicLink();
  } catch {
    return { kind: "missing" };
  }
  return isLink ? { kind: "symlink", target: readlinkSync(path) } : { kind: "file" };
}

/** The effective `core.symlinks` as "true" or "false" (Git folds no, off and 0), or undefined when unset or outside a Git checkout. */
export function readCoreSymlinks(root: string, env: Record<string, string>): string | undefined {
  const args = ["-C", root, "config", "--type=bool", "--get", "core.symlinks"];
  const result = spawnSync("git", args, { env });
  return result.status === 0 ? result.stdout.toString().trim() : undefined;
}

/** The fixed fix text when the entry is not a link to AGENTS.md or Git has symlinks off; else undefined. */
export function agentEntryProblem(entry: AgentEntry, coreSymlinks?: string): string | undefined {
  const target = entry.kind === "symlink" ? entry.target.replace(/^\.[/\\]/u, "") : undefined;
  const linked = target === "AGENTS.md";
  return linked && coreSymlinks?.toLowerCase() !== "false" ? undefined : AGENT_ENTRY_FIX;
}

export function checkAgentEntry(
  root: string,
  env: Record<string, string> = cleanGitEnv(),
): string | undefined {
  return agentEntryProblem(readAgentEntry(root), readCoreSymlinks(root, env));
}
