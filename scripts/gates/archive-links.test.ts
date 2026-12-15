import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { cleanGitEnv } from "../lib/git-env.ts";

// planning#213: the links gate skips URLs with a scheme, so a typo in a permalink to the archive tag
// would pass it. Every such permalink must name a path that is listed as archived and absent at head.
const root = resolve(import.meta.dir, "..", "..");
const LIST = "docs/archive-2026-12.txt";
const PERMALINK = /blob\/docs-archive-2026-12\/([^\s)>\]"'`<#]+)/gu;

const archived = readFileSync(join(root, LIST), "utf8")
  .split(/\r?\n/u)
  .filter((line) => line !== "" && !line.startsWith("#"));

function trackedTextFiles(): string[] {
  return execFileSync(
    "git",
    ["-C", root, "ls-files", "--cached", "--others", "--exclude-standard", "-z"],
    { encoding: "utf8", env: cleanGitEnv() },
  )
    .split("\0")
    .filter(
      (file) =>
        file !== "" &&
        file !== LIST &&
        file !== "scripts/gates/archive-links.test.ts" &&
        existsSync(join(root, file)) &&
        /\.(md|ts|tsx|json|yml|yaml|txt|toml|pkl|mts)$/u.test(file),
    );
}

test("planning#213 every archived path is listed once and absent at head", () => {
  expect(archived.length).toBeGreaterThan(0);
  expect(new Set(archived).size).toBe(archived.length);
  expect(archived.filter((path) => existsSync(join(root, path)))).toEqual([]);
});

test("planning#213 every archive permalink names a listed path", () => {
  const unlisted: string[] = [];
  let found = 0;
  for (const file of trackedTextFiles())
    for (const match of readFileSync(join(root, file), "utf8").matchAll(PERMALINK)) {
      found += 1;
      const path = match[1] ?? "";
      if (!archived.includes(path) || existsSync(join(root, path)))
        unlisted.push(`${file}: ${path}`);
    }
  expect(found).toBeGreaterThan(0);
  expect(unlisted).toEqual([]);
});

test("planning#213 a typo in a permalink is caught", () => {
  const typo = "blob/docs-archive-2026-12/docs/evidence/metro-86-moved-uii.md";
  const path = [...typo.matchAll(PERMALINK)][0]?.[1] ?? "";
  expect(archived).not.toContain(path);
  expect(archived).toContain("docs/evidence/metro-86-moved-ui.md");
});

// planning#261: archived evidence is out of the agent-read path. The entry files, the docs map and
// the guides route agents, so none of them may link a file at the archive tag.
const ROUTING = /^(AGENTS\.md|CLAUDE\.md|docs\/README\.md|docs\/agents\/[^/]+\.md)$/u;

test("planning#261 no routing file links the archive tag", () => {
  const routing = trackedTextFiles().filter((file) => ROUTING.test(file));
  expect(routing).toContain("AGENTS.md");
  expect(routing).toContain("docs/agents/workflow.md");
  const linked = routing.filter(
    (file) => [...readFileSync(join(root, file), "utf8").matchAll(PERMALINK)].length > 0,
  );
  expect(linked).toEqual([]);
});
