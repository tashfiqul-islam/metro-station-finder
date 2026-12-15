import { readFileSync } from "node:fs";
import { resolve } from "node:path";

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

test("planning#225 every .env reader, cmdlet and alias, is denied for both Bash and PowerShell", () => {
  for (const reader of [
    "cat",
    "type",
    "gc",
    "Get-Content",
    "less",
    "head",
    "tail",
    "Select-String",
  ])
    expect(ENV_READERS).toContain(reader);
  for (const reader of ENV_READERS)
    for (const tool of ["Bash", "PowerShell"])
      expect(REQUIRED_DENY_RULES).toContain(`${tool}(${reader} *.env*)`);
  for (const path of ["./.env", "./.env.*", "**/.env", "**/.env.*"])
    expect(READ_DENY_RULES).toContain(`Read(${path})`);
});

test("planning#225 hook bypass through hooksPath and HK_SKIP_STEPS is denied", () => {
  const patterns = COMMAND_DENY_RULES.map(({ pattern }) => pattern);
  for (const pattern of ["git *core.hooksPath*", "git *core.hookspath*", "*HK_SKIP_STEPS*"])
    expect(patterns).toContain(pattern);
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
