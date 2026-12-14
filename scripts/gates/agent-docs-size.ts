import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

import { kindOf, parseKindMap } from "./docs-structure.ts";

/**
 * METRO-86: byte budgets for agent instructions. The root AGENTS.md is a map and every guide under
 * docs/agents/ stays short. Runbooks are operator procedures under docs/runbooks/ (planning#224):
 * exempt from the guide cap, with their own per-file cap. Bytes, not lines, because a budget is
 * about context cost.
 */
export const ROOT_CAP = 8192;
export const GUIDE_CAP = 6144;
/**
 * Total bytes of every docs/agents/*.md, the set agents are routed to. planning#213 set it at
 * 192,854 when runbooks still lived there; planning#224 moved them out and tightened it to the
 * 80 KB target (about 73 KB when set). Raising it needs a ticket.
 */
export const TOTAL_CAP = 80_000;
/** planning#224: each docs/runbooks/*.md stays at 12 KB or less; split a longer one by task. */
export const RUNBOOK_CAP = 12_288;

export interface Sized {
  path: string;
  bytes: number;
}

/** Files under docs/agents/ whose docs/README.md map kind is `guide` (runbooks and data are exempt). */
export function guidePaths(files: readonly string[], readme: string): string[] {
  const map = parseKindMap(readme);
  return files.filter(
    (file) =>
      file.startsWith("docs/agents/") && file.endsWith(".md") && kindOf(file, map) === "guide",
  );
}

/** One message per file over its cap; empty means every file is within budget. */
export function sizeProblems(rootFile: Sized, guides: readonly Sized[]): string[] {
  const problems: string[] = [];
  if (rootFile.bytes > ROOT_CAP)
    problems.push(
      `${rootFile.path} is ${rootFile.bytes} bytes, over the ${ROOT_CAP}-byte cap. Move detail to the guide a trigger row routes to, or history to an evidence file, and keep a link.`,
    );
  for (const guide of guides)
    if (guide.bytes > GUIDE_CAP)
      problems.push(
        `${guide.path} is ${guide.bytes} bytes, over the ${GUIDE_CAP}-byte cap. Move history, measurements and run IDs to the ADR or evidence file they came from with a link back, merge a narrow guide, or, if it is a procedure, move it to docs/runbooks/.`,
      );
  return problems;
}

/** One message when the files together pass TOTAL_CAP; empty means within budget. */
export function totalProblems(files: readonly Sized[]): string[] {
  const total = files.reduce((sum, file) => sum + file.bytes, 0);
  return total > TOTAL_CAP
    ? [
        `docs/agents/*.md is ${total} bytes in total, over the ${TOTAL_CAP}-byte cap. Move history to the ADR or evidence file it came from, or archive superseded text, merge overlapping guides, and move procedures to docs/runbooks/; do not raise the cap without a ticket.`,
      ]
    : [];
}

/** One message per runbook over RUNBOOK_CAP; empty means every runbook is within budget. */
export function runbookProblems(runbooks: readonly Sized[]): string[] {
  return runbooks
    .filter((runbook) => runbook.bytes > RUNBOOK_CAP)
    .map(
      (runbook) =>
        `${runbook.path} is ${runbook.bytes} bytes, over the ${RUNBOOK_CAP}-byte runbook cap. Split it by task into parts of about 12 KB or less, with a short index at the original path; move history to an evidence file. Do not raise the cap.`,
    );
}

/** Reads AGENTS.md, docs/README.md, docs/agents/ and docs/runbooks/ under `repoRoot` and returns the cap problems. */
export async function checkAgentDocs(repoRoot: string): Promise<string[]> {
  const sized = async (path: string): Promise<Sized> => ({
    path,
    bytes: (await readFile(join(repoRoot, path))).length,
  });
  const readme = await readFile(join(repoRoot, "docs/README.md"), "utf8");
  const names = (await readdir(join(repoRoot, "docs/agents"))).map((name) => `docs/agents/${name}`);
  const runbooks = (await readdir(join(repoRoot, "docs/runbooks"))).map(
    (name) => `docs/runbooks/${name}`,
  );
  return [
    ...sizeProblems(
      await sized("AGENTS.md"),
      await Promise.all(guidePaths(names, readme).map(sized)),
    ),
    ...totalProblems(await Promise.all(names.filter((name) => name.endsWith(".md")).map(sized))),
    ...runbookProblems(
      await Promise.all(runbooks.filter((name) => name.endsWith(".md")).map(sized)),
    ),
  ];
}
