import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  GUIDE_CAP,
  ROOT_CAP,
  RUNBOOK_CAP,
  TOTAL_CAP,
  checkAgentDocs,
  guidePaths,
  runbookProblems,
  sizeProblems,
  totalProblems,
} from "./agent-docs-size.ts";
import { kindOf, parseKindMap } from "./docs-structure.ts";

// METRO-86: the root AGENTS.md is a map and each guide stays short. Bytes, not lines, are the budget.
const root = resolve(import.meta.dir, "..", "..");

const README = [
  "## Kinds",
  "",
  "| Kind | What it is |",
  "| --- | --- |",
  "| guide | rules |",
  "| runbook | procedures |",
  "| data | machine-read files |",
  "",
  "## Map",
  "",
  "| Path | Kind | Note |",
  "| --- | --- | --- |",
  "| `docs/agents/` | guide | rules |",
  "| `docs/runbooks/` | runbook | procedures |",
  "| `docs/agents/skills.lock.json` | data | pins |",
  "",
].join("\n");

test("METRO-86 the real root file and every real guide are within their byte caps", async () => {
  expect(await checkAgentDocs(root)).toEqual([]);
});

test("METRO-86 the real reader finds an oversized root and guide on disk and does not apply the guide cap to a runbook", async () => {
  const dir = await mkdtemp(join(tmpdir(), "agent-docs-size-"));
  try {
    await mkdir(join(dir, "docs/agents"), { recursive: true });
    await mkdir(join(dir, "docs/runbooks"), { recursive: true });
    await writeFile(join(dir, "AGENTS.md"), "r".repeat(ROOT_CAP + 1));
    await writeFile(join(dir, "docs/README.md"), README);
    await writeFile(join(dir, "docs/agents/big.md"), "g".repeat(GUIDE_CAP + 1));
    await writeFile(join(dir, "docs/agents/small.md"), "ok");
    await writeFile(join(dir, "docs/runbooks/deploy-runbook.md"), "p".repeat(GUIDE_CAP * 2));
    await writeFile(join(dir, "docs/agents/skills.lock.json"), "d".repeat(GUIDE_CAP * 2));
    const problems = await checkAgentDocs(dir);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain("AGENTS.md");
    expect(problems[1]).toContain("docs/agents/big.md");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("planning#224 the real runbooks are mapped as runbooks under docs/runbooks/ and none is in docs/agents/", async () => {
  const readme = await readFile(join(root, "docs/README.md"), "utf8");
  const map = parseKindMap(readme);
  const runbooks = (await readdir(join(root, "docs/runbooks"))).map(
    (name) => `docs/runbooks/${name}`,
  );
  expect(runbooks).toContain("docs/runbooks/deploy-runbook.md");
  for (const runbook of runbooks) expect(kindOf(runbook, map)).toBe("runbook");
  const agents = (await readdir(join(root, "docs/agents"))).map((name) => `docs/agents/${name}`);
  for (const file of agents) expect(kindOf(file, map)).not.toBe("runbook");
  const guides = guidePaths(agents, readme);
  expect(guides).toContain("docs/agents/workflow.md");
  expect(guides).not.toContain("docs/agents/skills.lock.json");
});

test("METRO-86 the caps are 8192 and 6144 bytes, counted in bytes: an exact-cap guide passes, one byte over fails", () => {
  expect(ROOT_CAP).toBe(8192);
  expect(GUIDE_CAP).toBe(6144);
  const ok = { path: "docs/agents/ok.md", bytes: GUIDE_CAP };
  expect(sizeProblems({ path: "AGENTS.md", bytes: ROOT_CAP }, [ok])).toEqual([]);
  // Fewer characters than the cap, more bytes.
  const text = "é".repeat(GUIDE_CAP / 2 + 1);
  expect(text.length).toBeLessThan(GUIDE_CAP);
  const big = { path: "docs/agents/big.md", bytes: new TextEncoder().encode(text).length };
  const problems = sizeProblems({ path: "AGENTS.md", bytes: ROOT_CAP }, [ok, big]);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain("docs/agents/big.md");
});

test("planning#224 the total cap is 80,000 bytes: an exact-cap total passes, one byte over fails", () => {
  expect(TOTAL_CAP).toBe(80_000);
  const files = [
    { path: "docs/agents/a.md", bytes: TOTAL_CAP - 1 },
    { path: "docs/agents/b.md", bytes: 1 },
  ];
  expect(totalProblems(files)).toEqual([]);
  const problems = totalProblems([...files, { path: "docs/agents/c.md", bytes: 1 }]);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain(`${TOTAL_CAP + 1} bytes in total`);
});

test("planning#213 growth past the total cap on disk fails, counting docs/agents markdown but not JSON or runbooks", async () => {
  const dir = await mkdtemp(join(tmpdir(), "agent-docs-total-"));
  try {
    await mkdir(join(dir, "docs/agents"), { recursive: true });
    await mkdir(join(dir, "docs/runbooks"), { recursive: true });
    await writeFile(join(dir, "AGENTS.md"), "ok");
    await writeFile(join(dir, "docs/README.md"), README);
    await writeFile(join(dir, "docs/agents/skills.lock.json"), "d".repeat(TOTAL_CAP));
    await writeFile(join(dir, "docs/runbooks/deploy-runbook.md"), "p".repeat(RUNBOOK_CAP));
    // Exactly TOTAL_CAP bytes of guides, none over the guide cap.
    let left = TOTAL_CAP;
    for (let index = 0; left > 0; index += 1) {
      const bytes = Math.min(GUIDE_CAP, left);
      await writeFile(join(dir, `docs/agents/g${index}.md`), "g".repeat(bytes));
      left -= bytes;
    }
    expect(await checkAgentDocs(dir)).toEqual([]);
    await writeFile(join(dir, "docs/agents/small.md"), "ok");
    const problems = await checkAgentDocs(dir);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("docs/agents/*.md");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("planning#224 the runbook cap is 12,288 bytes: an exact-cap runbook passes, one byte over fails", () => {
  expect(RUNBOOK_CAP).toBe(12_288);
  expect(runbookProblems([{ path: "docs/runbooks/ok.md", bytes: RUNBOOK_CAP }])).toEqual([]);
  const problems = runbookProblems([{ path: "docs/runbooks/big.md", bytes: RUNBOOK_CAP + 1 }]);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain("docs/runbooks/big.md is 12289 bytes");
  expect(problems[0]).toMatch(/split/iu);
});

test("planning#224 a 12,289-byte runbook on disk fails and a 12,288-byte one passes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "agent-docs-runbook-"));
  try {
    await mkdir(join(dir, "docs/agents"), { recursive: true });
    await mkdir(join(dir, "docs/runbooks"), { recursive: true });
    await writeFile(join(dir, "AGENTS.md"), "ok");
    await writeFile(join(dir, "docs/README.md"), README);
    await writeFile(join(dir, "docs/runbooks/a-runbook.md"), "p".repeat(12_288));
    expect(await checkAgentDocs(dir)).toEqual([]);
    await writeFile(join(dir, "docs/runbooks/b-runbook.md"), "p".repeat(12_289));
    const problems = await checkAgentDocs(dir);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("docs/runbooks/b-runbook.md");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
