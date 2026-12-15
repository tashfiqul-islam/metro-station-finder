import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";

import { kindOf, parseKindMap, structureProblems } from "./docs-structure.ts";

// METRO-75: every docs file is reachable from the docs/README.md map, and the byte-cap gate reads kinds from it.
const root = resolve(import.meta.dir, "..", "..");

async function filesUnder(dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(join(root, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) found.push(...(await filesUnder(path)));
    else found.push(path);
  }
  return found;
}
const README = [
  "## Map",
  "",
  "| Path | Kind | Notes |",
  "| --- | --- | --- |",
  "| `docs/README.md` | index | the map |",
  "| `docs/adr/` | decision | ADRs |",
  "| `docs/adr/0000-template.md` | template | the form |",
  "| `docs/specifications/` | contract | specs |",
  "| `docs/runbooks/` | runbook | procedures |",
  "| `docs/agents/` | guide | rules |",
  "",
].join("\n");

test("METRO-75 parseKindMap reads path-and-kind rows and ignores other tables and prose", () => {
  const map = parseKindMap(`${README}\n| decision | x |\nprose\n`);
  expect(map.get("docs/adr/")).toBe("decision");
  expect(map.get("docs/runbooks/")).toBe("runbook");
  expect(map.size).toBe(6);
});

test("METRO-75 kindOf prefers the exact file row over the directory row", () => {
  const map = parseKindMap(README);
  expect(kindOf("docs/adr/0000-template.md", map)).toBe("template");
  expect(kindOf("docs/runbooks/cutover-runbook.md", map)).toBe("runbook");
  expect(kindOf("docs/agents/workflow.md", map)).toBe("guide");
  expect(kindOf("docs/adr/0001-x.md", map)).toBe("decision");
  expect(kindOf("docs/stray/notes.md", map)).toBeUndefined();
});

const FILES = [
  "docs/README.md",
  "docs/adr/0000-template.md",
  "docs/adr/0001-x.md",
  "docs/specifications/a.md",
  "docs/runbooks/cutover-runbook.md",
  "docs/agents/workflow.md",
];

test("METRO-75 structureProblems passes when every file has a row and every row a file, and fails on a stray file or an empty row or evidence outside docs/evidence/", () => {
  expect(structureProblems(FILES, README)).toEqual([]);
  expect(structureProblems([...FILES, "docs/stray/notes.md"], README)).toEqual([
    "docs/stray/notes.md has no row in docs/README.md",
  ]);
  expect(
    structureProblems(
      [...FILES, "docs/agents/metro-1.md"],
      `${README}| \`docs/agents/metro-1.md\` | evidence | misplaced |\n`,
    ),
  ).toEqual(["docs/agents/metro-1.md is evidence outside docs/evidence/"]);
  expect(structureProblems(FILES.slice(0, 1), README)).toEqual([
    "map row docs/adr/ matches no file",
    "map row docs/adr/0000-template.md matches no file",
    "map row docs/specifications/ matches no file",
    "map row docs/runbooks/ matches no file",
    "map row docs/agents/ matches no file",
  ]);
});

test("METRO-75 every docs file has a row in docs/README.md and every row a file", async () => {
  const readme = await readFile(join(root, "docs/README.md"), "utf8");
  expect(structureProblems(await filesUnder("docs"), readme)).toEqual([]);
});
