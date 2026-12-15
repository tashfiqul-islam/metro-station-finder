import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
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

// Windows without Developer Mode cannot create a symlink (EPERM); probe once and skip with a reason.
const canSymlink = (() => {
  const probe = join(tmpdir(), `metro-symlink-probe-${process.pid}`);
  try {
    symlinkSync("target", probe);
    rmSync(probe, { force: true });
    return true;
  } catch {
    return false;
  }
})();

test("planning#218 the fix names the single import line CLAUDE.md must hold", () => {
  expect(AGENT_ENTRY_FIX).toContain("CLAUDE.md must be a regular file");
  expect(AGENT_ENTRY_FIX).toContain("the single line @AGENTS.md (no BOM)");
});

test("planning#218 only a regular file holding the import line passes", () => {
  expect(agentEntryProblem({ kind: "file", content: "@AGENTS.md\n" })).toBeUndefined();
  expect(agentEntryProblem({ kind: "file", content: "@AGENTS.md\r\n" })).toBeUndefined();
  expect(agentEntryProblem({ kind: "file", content: "@AGENTS.md" })).toBeUndefined();
  for (const content of ["", "AGENTS.md", "@AGENTS.md\n\n", "@AGENTS.md\nmore\n", "@README.md\n"])
    expect(agentEntryProblem({ kind: "file", content })).toBe(AGENT_ENTRY_FIX);
  expect(agentEntryProblem({ kind: "symlink" })).toBe(AGENT_ENTRY_FIX);
  expect(agentEntryProblem({ kind: "other" })).toBe(AGENT_ENTRY_FIX);
  expect(agentEntryProblem({ kind: "missing" })).toBe(AGENT_ENTRY_FIX);
});

test("planning#218 reads a missing entry and a regular file from disk", async () => {
  await withDirectory(async (root) => {
    expect(readAgentEntry(root)).toEqual({ kind: "missing" });
    expect(checkAgentEntry(root)).toBe(AGENT_ENTRY_FIX);
    await writeFile(join(root, "CLAUDE.md"), "@AGENTS.md\n");
    expect(readAgentEntry(root)).toEqual({ kind: "file", content: "@AGENTS.md\n" });
    expect(checkAgentEntry(root)).toBeUndefined();
    await writeFile(join(root, "CLAUDE.md"), "# other\n");
    expect(checkAgentEntry(root)).toBe(AGENT_ENTRY_FIX);
  });
});

test("planning#218 a UTF-8 BOM before the import line fails with the fixed message", async () => {
  await withDirectory(async (root) => {
    writeFileSync(join(root, "CLAUDE.md"), "\uFEFF@AGENTS.md\n");
    expect(checkAgentEntry(root)).toBe(AGENT_ENTRY_FIX);
  });
});

test("planning#218 a directory named CLAUDE.md fails with the fixed message, not a raw error", async () => {
  await withDirectory(async (root) => {
    mkdirSync(join(root, "CLAUDE.md"));
    expect(readAgentEntry(root)).toEqual({ kind: "other" });
    expect(checkAgentEntry(root)).toBe(AGENT_ENTRY_FIX);
  });
});

// A named function, so the jest rules see its assertions as part of a test (same form as hooks-status.test.ts).
async function realSymlinkFails(): Promise<void> {
  await withDirectory(async (root) => {
    await writeFile(join(root, "AGENTS.md"), "x");
    symlinkSync("AGENTS.md", join(root, "CLAUDE.md"));
    expect(readAgentEntry(root)).toEqual({ kind: "symlink" });
    expect(checkAgentEntry(root)).toBe(AGENT_ENTRY_FIX);
  });
}

test.skipIf(!canSymlink)(
  "planning#218 a real symlink fails (skipped when this OS user cannot create symlinks)",
  realSymlinkFails,
);
