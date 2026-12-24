import { isRecord } from "../lib/guards.ts";

/** Local secret files: `.env*` and Wrangler's `.dev.vars*`. */
const SECRET_FILES: readonly string[] = [".env", ".dev.vars"];

/** Programs that print a file, each denied on secret-file paths for both shell tools. */
const ENV_READERS: readonly string[] = [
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

/**
 * Deny rules the checked-in `.claude/settings.json` must keep, each mapped to the AGENTS.md hard rule it enforces.
 * Prefix matching cannot catch every spelling, so these rules back the hard rules up and do not replace them. A trailing
 * ` *` that is a rule's only wildcard also matches the bare command.
 */
export const COMMAND_DENY_RULES: readonly {
  readonly pattern: string;
  readonly hardRule: string;
}[] = [
  ...ENV_READERS.flatMap((reader) =>
    SECRET_FILES.map((file) => ({
      pattern: `${reader} *${file}*`,
      hardRule: "never read, print or copy secrets or .env files",
    })),
  ),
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
    "git *core.hooksPath*",
    "git *core.hookspath*",
    // The owner-only HK_SKIP_STEPS exception (quality-gates) is never an agent's to use.
    "*HK_SKIP_STEPS*",
  ].map((pattern) => ({
    pattern,
    hardRule: "never bypass hooks (--no-verify, hooksPath, HK_SKIP_STEPS)",
  })),
  ...[
    // Every false spelling Git accepts for a boolean, in both key spellings.
    ...["false", "0", "no", "off"].flatMap((value) =>
      ["gpgsign", "gpgSign"].flatMap((key) => [
        `git *commit.${key}=${value}*`,
        `git config*commit.${key} ${value}*`,
      ]),
    ),
    // Unsetting falls back to the default (unsigned): `--unset`, `--unset-all` and `unset`.
    ...["gpgsign", "gpgSign"].map((key) => `git config*unset*commit.${key}*`),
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
    ...["PATCH", "PUT", "DELETE"].flatMap((method) => [
      `gh api *-X ${method}*`,
      `gh api *-X${method}*`,
      `gh api *--method ${method}*`,
      `gh api *--method=${method}*`,
    ]),
    ...["rulesets", "/protection"].flatMap((path) => [
      `gh api *-X*POST*${path}*`,
      `gh api *${path}*-X*POST*`,
      `gh api *--method*POST*${path}*`,
      `gh api *${path}*--method*POST*`,
    ]),
    "gh repo edit*",
  ].map((pattern) => ({
    pattern,
    hardRule:
      "ask first on permissions and gate policy (repository settings, rulesets, protection)",
  })),
];

/** Read-tool deny rules for the secret files. A script that opens the file itself is not caught. */
export const READ_DENY_RULES: readonly string[] = SECRET_FILES.flatMap((file) =>
  ["./", "/", "**/"].flatMap((anchor) => [`Read(${anchor}${file})`, `Read(${anchor}${file}.*)`]),
);

/** Every rule the deny list must hold: the Read rules, plus each command pattern for both shell tools. */
export const REQUIRED_DENY_RULES: readonly string[] = [
  ...READ_DENY_RULES,
  ...COMMAND_DENY_RULES.flatMap(({ pattern }) => [`Bash(${pattern})`, `PowerShell(${pattern})`]),
];

/**
 * The reviewed Claude Code hooks, exactly as `.claude/settings.json` must hold them. They run `mise` without a shell, so
 * the same entry works on every platform, with the pinned Node. The guard fails closed; the Stop hook does not, so a
 * broken check cannot trap a session.
 */
export const REVIEWED_HOOKS = {
  PreToolUse: [
    {
      matcher: "Bash|PowerShell",
      hooks: [
        {
          type: "command",
          command: "mise",
          args: [
            "exec",
            "-C",
            "${CLAUDE_PROJECT_DIR}",
            "--",
            "node",
            "${CLAUDE_PROJECT_DIR}/scripts/agent-hooks/bypass-guard-hook.ts",
          ],
          onFailure: "block",
        },
      ],
    },
  ],
  Stop: [
    {
      hooks: [
        {
          type: "command",
          command: "mise",
          args: [
            "exec",
            "-C",
            "${CLAUDE_PROJECT_DIR}",
            "--",
            "node",
            "${CLAUDE_PROJECT_DIR}/scripts/agent-hooks/stop-check-fast-hook.ts",
          ],
        },
      ],
    },
  ],
} as const;

const FILE = ".claude/settings.json";

function onlyKeys(value: Record<string, unknown>, keys: string[], where: string): string[] {
  return Object.keys(value)
    .filter((name) => !keys.includes(name))
    .map((name) => `${FILE}: ${where} may hold only "${keys.join('", "')}", found "${name}"`);
}

/** Problems with the parsed settings: a missing deny rule, any extra key, or hooks that differ from REVIEWED_HOOKS. */
export function denyRuleProblems(settings: unknown): string[] {
  if (!isRecord(settings)) return [`${FILE}: expected a JSON object`];
  const permissions = settings["permissions"];
  if (!isRecord(permissions)) return [`${FILE}: permissions object missing`];
  const deny = Array.isArray(permissions["deny"]) ? permissions["deny"] : [];
  return [
    ...onlyKeys(settings, ["permissions", "hooks"], "the top level"),
    ...onlyKeys(permissions, ["deny"], "permissions"),
    ...(JSON.stringify(settings["hooks"]) === JSON.stringify(REVIEWED_HOOKS)
      ? []
      : [`${FILE}: hooks must equal REVIEWED_HOOKS in scripts/gates/claude-deny.ts`]),
    ...REQUIRED_DENY_RULES.filter((rule) => !deny.includes(rule)).map(
      (rule) => `${FILE}: deny rule missing: ${rule}`,
    ),
  ];
}
