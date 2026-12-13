import { readFileSync } from "node:fs";

test("METRO-36 the tracked reviewer definition is read-only", () => {
  const agent = readFileSync(".claude/agents/independent-reviewer.md", "utf8");
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/u.exec(agent)?.[1] ?? "";
  expect(frontmatter).toMatch(/^name: independent-reviewer$/mu);
  expect(frontmatter).toMatch(/^tools: Read, Glob, Grep$/mu);
  expect(frontmatter).not.toMatch(/Write|Edit|Bash|WebFetch|NotebookEdit|Agent/u);
});
