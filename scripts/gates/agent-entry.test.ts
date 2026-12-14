import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { AGENT_ENTRY_FIX, agentEntryProblem, checkAgentEntry, readAgentEntry } from "./agent-entry";

async function withDirectory(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "metro-agent-entry-"));
  try {
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("planning#218 the fix names the import line CLAUDE.md must hold", () => {
  expect(AGENT_ENTRY_FIX).toContain("CLAUDE.md must be a regular file");
  expect(AGENT_ENTRY_FIX).toContain("`@AGENTS.md`");
});

test("planning#218 only a regular file holding the import line passes", () => {
  expect(agentEntryProblem({ kind: "file", content: "@AGENTS.md\n" })).toBeUndefined();
  expect(agentEntryProblem({ kind: "file", content: "@AGENTS.md\r\n" })).toBeUndefined();
  expect(agentEntryProblem({ kind: "file", content: "@AGENTS.md" })).toBeUndefined();
  for (const content of ["", "AGENTS.md", "@AGENTS.md\n\n", "@AGENTS.md\nmore\n", "@README.md\n"])
    expect(agentEntryProblem({ kind: "file", content })).toBe(AGENT_ENTRY_FIX);
  expect(agentEntryProblem({ kind: "symlink" })).toBe(AGENT_ENTRY_FIX);
  expect(agentEntryProblem({ kind: "missing" })).toBe(AGENT_ENTRY_FIX);
});

test("planning#218 reads a missing entry, a regular file and a real symlink from disk", async () => {
  await withDirectory(async (root) => {
    expect(readAgentEntry(root)).toEqual({ kind: "missing" });
    expect(checkAgentEntry(root)).toBe(AGENT_ENTRY_FIX);
    await writeFile(join(root, "AGENTS.md"), "x");
    await writeFile(join(root, "CLAUDE.md"), "@AGENTS.md\n");
    expect(readAgentEntry(root)).toEqual({ kind: "file", content: "@AGENTS.md\n" });
    expect(checkAgentEntry(root)).toBeUndefined();
    await writeFile(join(root, "CLAUDE.md"), "# other\n");
    expect(checkAgentEntry(root)).toBe(AGENT_ENTRY_FIX);
    await rm(join(root, "CLAUDE.md"));
    await symlink("AGENTS.md", join(root, "CLAUDE.md"));
    expect(readAgentEntry(root)).toEqual({ kind: "symlink" });
    expect(checkAgentEntry(root)).toBe(AGENT_ENTRY_FIX);
  });
});
