import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { isRecord } from "../lib/guards.ts";
import {
  COMMAND_DENY_RULES,
  ENV_READERS,
  READ_DENY_RULES,
  REQUIRED_DENY_RULES,
  denyRuleProblems,
} from "./claude-deny";

const settings: unknown = JSON.parse(
  readFileSync(resolve(import.meta.dir, "..", "..", ".claude", "settings.json"), "utf8"),
);

function withDeny(deny: string[]) {
  return { permissions: { deny } };
}

test("planning#225 the checked-in settings hold every required deny rule and no allow rule", () => {
  expect(denyRuleProblems(settings)).toEqual([]);
});

test("planning#225 removing any one required deny rule fails the gate naming that rule", () => {
  for (const rule of REQUIRED_DENY_RULES) {
    const problems = denyRuleProblems(
      withDeny(REQUIRED_DENY_RULES.filter((kept) => kept !== rule)),
    );
    expect(problems).toEqual([`.claude/settings.json: deny rule missing: ${rule}`]);
  }
});

test("planning#225 every command pattern is denied for both Bash and PowerShell", () => {
  for (const { pattern, hardRule } of COMMAND_DENY_RULES) {
    expect(REQUIRED_DENY_RULES).toContain(`Bash(${pattern})`);
    expect(REQUIRED_DENY_RULES).toContain(`PowerShell(${pattern})`);
    expect(hardRule.length).toBeGreaterThan(0);
  }
});

// Literal pins, independent of the exported lists: shrinking a list and the file together still fails.
const PINNED_READERS = [
  "cat",
  "type",
  "gc",
  "Get-Content",
  "less",
  "more",
  "head",
  "tail",
  "grep",
  "rg",
  "Select-String",
  "sls",
];
const PINNED_COMMANDS = [
  "git push --force*",
  "git push -f *",
  "git push * +*",
  "git push --no-verify*",
  "git commit --no-verify*",
  "git commit -n *",
  "git *core.hooksPath*",
  "git *core.hookspath*",
  "*HK_SKIP_STEPS*",
  "git *commit.gpgsign=false*",
  "git *commit.gpgSign=0*",
  "git *commit.gpgsign=no*",
  "git *commit.gpgSign=off*",
  "git config*commit.gpgsign false*",
  "git config*commit.gpgSign 0*",
  "git config*commit.gpgsign no*",
  "git config*commit.gpgSign off*",
  "git *--no-gpg-sign*",
  "gh release create*",
  "gh release edit*",
  "gh release delete*",
  "gh pr merge --admin*",
  "gh repo edit*",
  "gh api *-X PATCH*",
  "gh api *-X PUT*",
  "gh api *-X DELETE*",
  "gh api *--method*POST*rulesets*",
  "gh api *-X*POST*/protection*",
];

test("planning#225 the real settings file holds every pinned family for both shell tools", () => {
  const permissions = isRecord(settings) ? settings["permissions"] : undefined;
  const deny = isRecord(permissions) ? permissions["deny"] : undefined;
  if (!Array.isArray(deny)) throw new Error("settings.json has no permissions.deny list");
  for (const file of [".env", ".dev.vars"]) {
    for (const anchor of ["./", "/", "**/"]) {
      expect(deny).toContain(`Read(${anchor}${file})`);
      expect(deny).toContain(`Read(${anchor}${file}.*)`);
    }
    for (const reader of PINNED_READERS)
      for (const tool of ["Bash", "PowerShell"])
        expect(deny).toContain(`${tool}(${reader} *${file}*)`);
  }
  for (const pattern of PINNED_COMMANDS)
    for (const tool of ["Bash", "PowerShell"]) expect(deny).toContain(`${tool}(${pattern})`);
});

test("planning#225 the exported lists cover every pinned reader and secret-file Read rule", () => {
  expect(new Set(ENV_READERS)).toEqual(new Set(PINNED_READERS));
  expect(READ_DENY_RULES).toContain("Read(**/.dev.vars)");
  expect(READ_DENY_RULES).toContain("Read(**/.dev.vars.*)");
});

for (const key of ["allow", "ask", "defaultMode"])
  test(`planning#225 permissions holding "${key}" beside deny fails`, () => {
    const permissions = {
      deny: [...REQUIRED_DENY_RULES],
      [key]: key === "defaultMode" ? "default" : [],
    };
    expect(denyRuleProblems({ permissions })).toEqual([
      `.claude/settings.json: permissions may hold only "deny", found "${key}"`,
    ]);
  });

for (const key of ["hooks", "env"])
  test(`planning#225 a top-level "${key}" beside permissions fails`, () => {
    expect(denyRuleProblems({ ...withDeny([...REQUIRED_DENY_RULES]), [key]: {} })).toEqual([
      `.claude/settings.json: the top level may hold only "permissions", found "${key}"`,
    ]);
  });

test("planning#225 a missing deny list, missing permissions or a non-object file fail", () => {
  expect(denyRuleProblems({ permissions: {} })).toHaveLength(REQUIRED_DENY_RULES.length);
  for (const broken of [{}, { permissions: [] }])
    expect(denyRuleProblems(broken)).toEqual([".claude/settings.json: permissions object missing"]);
  for (const broken of [undefined, [], "x"])
    expect(denyRuleProblems(broken)).toEqual([".claude/settings.json: expected a JSON object"]);
});

test("planning#225 explicit write methods and settings-path POSTs are denied, reads are not", () => {
  const patterns = COMMAND_DENY_RULES.map(({ pattern }) => pattern);
  for (const method of ["PATCH", "PUT", "DELETE"])
    expect(patterns).toContain(`gh api *-X ${method}*`);
  expect(patterns).toContain("gh api *-X*POST*rulesets*");
  expect(patterns).toContain("gh api */protection*--method*POST*");
  for (const tooBroad of [
    "gh api *-X*",
    "gh api *--method*",
    "gh api *rulesets*",
    "gh api */protection*",
  ])
    expect(patterns).not.toContain(tooBroad);
});
