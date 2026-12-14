import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The one fixed message for a broken agent entry point (planning#218). Never built from error text. */
export const AGENT_ENTRY_FIX =
  "CLAUDE.md must be a regular file (not a symlink) containing the single line @AGENTS.md (no BOM). Restore it with `git checkout -- CLAUDE.md`, or write that one line.";

export type AgentEntry =
  | { kind: "file"; content: string }
  | { kind: "symlink" }
  | { kind: "other" }
  | { kind: "missing" };

/** What `CLAUDE.md` is on disk: a regular file with its content, a symlink, something else (a directory), or absent. */
export function readAgentEntry(root: string): AgentEntry {
  const path = join(root, "CLAUDE.md");
  let stat: ReturnType<typeof lstatSync>;
  try {
    stat = lstatSync(path);
  } catch {
    return { kind: "missing" };
  }
  if (stat.isSymbolicLink()) return { kind: "symlink" };
  if (!stat.isFile()) return { kind: "other" };
  return { kind: "file", content: readFileSync(path, "utf8") };
}

/** The fixed fix text unless the entry is a regular file holding exactly the import line; else undefined. */
export function agentEntryProblem(entry: AgentEntry): string | undefined {
  // One trailing line ending is allowed; nothing else. A UTF-8 BOM stays in the string, so it fails.
  const exact = entry.kind === "file" && entry.content.replace(/\r?\n$/u, "") === "@AGENTS.md";
  return exact ? undefined : AGENT_ENTRY_FIX;
}

export function checkAgentEntry(root: string): string | undefined {
  return agentEntryProblem(readAgentEntry(root));
}
