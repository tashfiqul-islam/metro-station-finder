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

test("planning#225 an allow list, a missing deny list or missing permissions fail", () => {
  expect(denyRuleProblems({ permissions: { deny: [...REQUIRED_DENY_RULES], allow: [] } })).toEqual([
    ".claude/settings.json: allow rules are not permitted",
  ]);
  expect(denyRuleProblems({ permissions: {} })).toHaveLength(REQUIRED_DENY_RULES.length);
  for (const broken of [undefined, {}, { permissions: [] }])
    expect(denyRuleProblems(broken)).toEqual([".claude/settings.json: permissions object missing"]);
});
