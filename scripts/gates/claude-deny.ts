import { isRecord } from "../lib/guards.ts";

/**
 * Deny rules the checked-in `.claude/settings.json` must keep (planning#225), each mapped to the
 * AGENTS.md hard rule it enforces. Bash prefix matching cannot catch every spelling (`git -C . push`,
 * `sh -c`, combined short flags), so these rules back the hard rules up and do not replace them.
 */
export const COMMAND_DENY_RULES: readonly {
  readonly pattern: string;
  readonly hardRule: string;
}[] = [
  ...[
    "git push --force*",
    "git push * --force*",
    "git push -f *",
    "git push * -f",
    "git push * -f *",
    "git push * +*",
  ].map((pattern) => ({ pattern, hardRule: "no force push (quality-gates: no force-push)" })),
  ...[
    "git push --no-verify*",
    "git push * --no-verify*",
    "git commit --no-verify*",
    "git commit * --no-verify*",
    "git commit -n *",
    "git commit * -n",
    "git commit * -n *",
  ].map((pattern) => ({ pattern, hardRule: "never bypass hooks (--no-verify)" })),
  ...[
    "git *commit.gpgsign=false*",
    "git *commit.gpgSign=false*",
    "git config*commit.gpgsign false*",
    "git config*commit.gpgSign false*",
    "git *--no-gpg-sign*",
  ].map((pattern) => ({ pattern, hardRule: "never bypass signing (commit.gpgsign)" })),
  ...["gh release create*", "gh release edit*", "gh release delete*"].map((pattern) => ({
    pattern,
    hardRule: "agents never create, edit or delete a release (workflow: Releases)",
  })),
  ...["gh pr merge --admin*", "gh pr merge * --admin*"].map((pattern) => ({
    pattern,
    hardRule: "ask first on gate policy; no ruleset bypass (quality-gates: no bypass)",
  })),
  ...[
    "gh api *-X*",
    "gh api *--method*",
    "gh api *rulesets*",
    "gh api */protection*",
    "gh repo edit*",
  ].map((pattern) => ({
    pattern,
    hardRule:
      "ask first on permissions and gate policy (repository settings, rulesets, protection)",
  })),
];

/** File-read deny rules: the hard rule "never read secrets or .env files". */
export const READ_DENY_RULES: readonly string[] = [
  "Read(./.env)",
  "Read(./.env.*)",
  "Read(/.env)",
  "Read(/.env.*)",
  "Read(**/.env)",
  "Read(**/.env.*)",
  "PowerShell(Get-Content *.env*)",
];

/** Every rule the deny list must hold: the reads, plus each command pattern for both shell tools. */
export const REQUIRED_DENY_RULES: readonly string[] = [
  ...READ_DENY_RULES,
  ...COMMAND_DENY_RULES.flatMap(({ pattern }) => [`Bash(${pattern})`, `PowerShell(${pattern})`]),
];

/** Problems with the parsed settings: a missing deny rule, or any allow rule (the file holds deny rules only). */
export function denyRuleProblems(settings: unknown): string[] {
  const permissions = isRecord(settings) ? settings["permissions"] : undefined;
  if (!isRecord(permissions)) return [".claude/settings.json: permissions object missing"];
  const deny = Array.isArray(permissions["deny"]) ? permissions["deny"] : [];
  const problems = REQUIRED_DENY_RULES.filter((rule) => !deny.includes(rule)).map(
    (rule) => `.claude/settings.json: deny rule missing: ${rule}`,
  );
  if ("allow" in permissions) problems.push(".claude/settings.json: allow rules are not permitted");
  return problems;
}
