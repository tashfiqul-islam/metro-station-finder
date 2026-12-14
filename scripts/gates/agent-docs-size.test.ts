import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  GUIDE_CAP,
  ROOT_CAP,
  TOTAL_CAP,
  checkAgentDocs,
  guidePaths,
  sizeProblems,
  totalProblems,
} from "./agent-docs-size.ts";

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
  "| `docs/agents/deploy-runbook.md` | runbook | one file |",
  "| `docs/agents/skills.lock.json` | data | pins |",
  "",
].join("\n");

test("METRO-86 the real root file and every real guide are within their byte caps", async () => {
  expect(await checkAgentDocs(root)).toEqual([]);
});

test("METRO-86 the real reader finds an oversized root and guide on disk and skips a runbook", async () => {
  const dir = await mkdtemp(join(tmpdir(), "agent-docs-size-"));
  try {
    await mkdir(join(dir, "docs/agents"), { recursive: true });
    await writeFile(join(dir, "AGENTS.md"), "r".repeat(ROOT_CAP + 1));
    await writeFile(join(dir, "docs/README.md"), README);
    await writeFile(join(dir, "docs/agents/big.md"), "g".repeat(GUIDE_CAP + 1));
    await writeFile(join(dir, "docs/agents/small.md"), "ok");
    await writeFile(join(dir, "docs/agents/deploy-runbook.md"), "p".repeat(GUIDE_CAP * 2));
    await writeFile(join(dir, "docs/agents/skills.lock.json"), "d".repeat(GUIDE_CAP * 2));
    const problems = await checkAgentDocs(dir);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain("AGENTS.md");
    expect(problems[1]).toContain("docs/agents/big.md");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("METRO-86 the real runbooks are exempt and the real guides are found by kind", async () => {
  const readme = await readFile(join(root, "docs/README.md"), "utf8");
  const names = (await readdir(join(root, "docs/agents"))).map((name) => `docs/agents/${name}`);
  const guides = guidePaths(names, readme);
  for (const runbook of [
    "cutover-runbook",
    "deploy-runbook",
    "github-settings",
    "maintenance-runbook",
  ])
    expect(guides).not.toContain(`docs/agents/${runbook}.md`);
  expect(guides).toContain("docs/agents/workflow.md");
  expect(guides).not.toContain("docs/agents/skills.lock.json");
});

test("METRO-86 an oversized root fixture fails and names the cap and the fix", () => {
  const problems = sizeProblems({ path: "AGENTS.md", bytes: ROOT_CAP + 1 }, []);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain("AGENTS.md");
  expect(problems[0]).toContain(`${ROOT_CAP + 1} bytes`);
  expect(problems[0]).toContain(`${ROOT_CAP}`);
  expect(problems[0]).toMatch(/move|evidence/iu);
});

test("METRO-86 an oversized guide fixture fails and an exact-cap one passes", () => {
  const ok = { path: "docs/agents/ok.md", bytes: GUIDE_CAP };
  const big = { path: "docs/agents/big.md", bytes: GUIDE_CAP + 1 };
  expect(sizeProblems({ path: "AGENTS.md", bytes: ROOT_CAP }, [ok])).toEqual([]);
  const problems = sizeProblems({ path: "AGENTS.md", bytes: ROOT_CAP }, [ok, big]);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain("docs/agents/big.md");
  expect(problems[0]).toContain(`${GUIDE_CAP}`);
});

test("METRO-86 the caps are 8192 and 6144 bytes", () => {
  expect(ROOT_CAP).toBe(8192);
  expect(GUIDE_CAP).toBe(6144);
});

test("METRO-86 a runbook and a data file are exempt but a guide fixture is not", () => {
  const names = [
    "docs/agents/deploy-runbook.md",
    "docs/agents/skills.lock.json",
    "docs/agents/new-guide.md",
    "docs/elsewhere/x.md",
  ];
  expect(guidePaths(names, README)).toEqual(["docs/agents/new-guide.md"]);
});

test("METRO-86 size is counted in bytes, not characters", () => {
  const text = "é".repeat(GUIDE_CAP / 2 + 1);
  expect(text.length).toBeLessThan(GUIDE_CAP);
  expect(
    sizeProblems({ path: "AGENTS.md", bytes: 1 }, [
      { path: "docs/agents/x.md", bytes: new TextEncoder().encode(text).length },
    ]),
  ).toHaveLength(1);
});

test("planning#213 the total cap is 192,854 bytes and an exact-cap total passes", () => {
  expect(TOTAL_CAP).toBe(192_854);
  expect(
    totalProblems([
      { path: "docs/agents/a.md", bytes: TOTAL_CAP - 1 },
      { path: "docs/agents/b.md", bytes: 1 },
    ]),
  ).toEqual([]);
});

test("planning#213 a total one byte over the cap fails and names the cap and the total", () => {
  const problems = totalProblems([
    { path: "docs/agents/a.md", bytes: TOTAL_CAP },
    { path: "docs/agents/b.md", bytes: 1 },
  ]);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain(`${TOTAL_CAP + 1} bytes in total`);
  expect(problems[0]).toContain(`${TOTAL_CAP}-byte cap`);
});

test("planning#213 growth past the total cap on disk fails, counting runbooks but not JSON", async () => {
  const dir = await mkdtemp(join(tmpdir(), "agent-docs-total-"));
  try {
    await mkdir(join(dir, "docs/agents"), { recursive: true });
    await writeFile(join(dir, "AGENTS.md"), "ok");
    await writeFile(join(dir, "docs/README.md"), README);
    await writeFile(join(dir, "docs/agents/skills.lock.json"), "d".repeat(TOTAL_CAP));
    await writeFile(join(dir, "docs/agents/deploy-runbook.md"), "p".repeat(TOTAL_CAP));
    expect(await checkAgentDocs(dir)).toEqual([]);
    await writeFile(join(dir, "docs/agents/small.md"), "ok");
    const problems = await checkAgentDocs(dir);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("docs/agents/*.md");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("planning#213 the real docs/agents total is within the cap", async () => {
  const names = (await readdir(join(root, "docs/agents"))).filter((name) => name.endsWith(".md"));
  const sizes = await Promise.all(
    names.map(async (name) => ({
      path: `docs/agents/${name}`,
      bytes: (await readFile(join(root, "docs/agents", name))).length,
    })),
  );
  expect(totalProblems(sizes)).toEqual([]);
});
