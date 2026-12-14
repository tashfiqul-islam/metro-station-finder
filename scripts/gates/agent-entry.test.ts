import { realpathSync } from "node:fs";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { cleanGitEnv } from "../lib/git-env";
import {
  AGENT_ENTRY_FIX,
  agentEntryProblem,
  checkAgentEntry,
  readAgentEntry,
  readCoreSymlinks,
} from "./agent-entry";

// Empty global and system config keep a developer's own core.symlinks from leaking in.
const nothing = process.platform === "win32" ? "NUL" : "/dev/null";
const env = () => ({ ...cleanGitEnv(), GIT_CONFIG_GLOBAL: nothing, GIT_CONFIG_SYSTEM: nothing });

function git(cwd: string, ...args: string[]) {
  const result = Bun.spawnSync(["git", ...args], { cwd, env: env() });
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
}

async function withDirectory(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "metro-agent-entry-"));
  try {
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("planning#210 the fix names core.symlinks and the checkout that restores the link", () => {
  expect(AGENT_ENTRY_FIX).toContain("CLAUDE.md is not a symlink to AGENTS.md.");
  expect(AGENT_ENTRY_FIX).toContain("`git config core.symlinks true`");
  expect(AGENT_ENTRY_FIX).toContain("`git checkout -- CLAUDE.md`");
});

test("planning#210 a link to AGENTS.md passes; a file, another target or a missing entry fails", () => {
  expect(agentEntryProblem({ kind: "symlink", target: "AGENTS.md" })).toBeUndefined();
  expect(agentEntryProblem({ kind: "symlink", target: ".\\AGENTS.md" }, "true")).toBeUndefined();
  expect(agentEntryProblem({ kind: "file" })).toBe(AGENT_ENTRY_FIX);
  expect(agentEntryProblem({ kind: "missing" })).toBe(AGENT_ENTRY_FIX);
  expect(agentEntryProblem({ kind: "symlink", target: "README.md" })).toBe(AGENT_ENTRY_FIX);
});

test("planning#210 core.symlinks=false fails even when the link is intact", () => {
  expect(agentEntryProblem({ kind: "symlink", target: "AGENTS.md" }, "false")).toBe(
    AGENT_ENTRY_FIX,
  );
  expect(agentEntryProblem({ kind: "symlink", target: "AGENTS.md" }, "FALSE")).toBe(
    AGENT_ENTRY_FIX,
  );
});

test("planning#210 reads a regular file, a missing entry and a real symlink", async () => {
  await withDirectory(async (root) => {
    expect(readAgentEntry(root)).toEqual({ kind: "missing" });
    await writeFile(join(root, "AGENTS.md"), "x");
    await writeFile(join(root, "CLAUDE.md"), "AGENTS.md");
    expect(readAgentEntry(root)).toEqual({ kind: "file" });
    expect(checkAgentEntry(root, env())).toBe(AGENT_ENTRY_FIX);
    await rm(join(root, "CLAUDE.md"));
    await symlink("AGENTS.md", join(root, "CLAUDE.md"));
    expect(readAgentEntry(root)).toEqual({ kind: "symlink", target: "AGENTS.md" });
    expect(checkAgentEntry(root, env())).toBeUndefined();
  });
});

test("planning#210 reads core.symlinks from Git, and nothing outside a repository", async () => {
  await withDirectory(async (root) => {
    const ceiling = realpathSync(tmpdir());
    expect(readCoreSymlinks(root, { ...env(), GIT_CEILING_DIRECTORIES: ceiling })).toBeUndefined();
    git(root, "init", "-b", "main");
    for (const off of ["no", "off", "0", "false"]) {
      git(root, "config", "core.symlinks", off);
      expect(readCoreSymlinks(root, env())).toBe("false");
    }
    for (const on of ["yes", "on", "1", "true"]) {
      git(root, "config", "core.symlinks", on);
      expect(readCoreSymlinks(root, env())).toBe("true");
    }
    git(root, "config", "core.symlinks", "false");
    expect(readCoreSymlinks(root, env())).toBe("false");
    await writeFile(join(root, "AGENTS.md"), "x");
    await symlink("AGENTS.md", join(root, "CLAUDE.md"));
    expect(checkAgentEntry(root, env())).toBe(AGENT_ENTRY_FIX);
    git(root, "config", "core.symlinks", "true");
    expect(checkAgentEntry(root, env())).toBeUndefined();
  });
});
