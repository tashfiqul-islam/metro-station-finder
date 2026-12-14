import { readFileSync } from "node:fs";

import { COMMAND_DENY_RULES, REQUIRED_DENY_RULES, denyRuleProblems } from "./claude-deny";

const settings: unknown = JSON.parse(readFileSync(".claude/settings.json", "utf8"));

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
