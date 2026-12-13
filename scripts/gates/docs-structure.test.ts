import { kindOf, parseKindMap } from "./docs-structure.ts";

// METRO-75: the byte-cap gate reads each file's kind from the docs/README.md map.
const README = [
  "## Map",
  "",
  "| Path | Kind | Notes |",
  "| --- | --- | --- |",
  "| `docs/README.md` | index | the map |",
  "| `docs/adr/` | decision | ADRs |",
  "| `docs/specifications/` | contract | specs |",
  "| `docs/agents/cutover-runbook.md` | runbook | one file |",
  "| `docs/agents/` | guide | rules |",
  "",
].join("\n");

test("METRO-75 parseKindMap reads path-and-kind rows and ignores other tables and prose", () => {
  const map = parseKindMap(`${README}\n| decision | x |\nprose\n`);
  expect(map.get("docs/adr/")).toBe("decision");
  expect(map.get("docs/agents/cutover-runbook.md")).toBe("runbook");
  expect(map.size).toBe(5);
});

test("METRO-75 kindOf prefers the exact file row over the directory row", () => {
  const map = parseKindMap(README);
  expect(kindOf("docs/agents/cutover-runbook.md", map)).toBe("runbook");
  expect(kindOf("docs/agents/workflow.md", map)).toBe("guide");
  expect(kindOf("docs/adr/0001-x.md", map)).toBe("decision");
  expect(kindOf("docs/stray/notes.md", map)).toBeUndefined();
});
