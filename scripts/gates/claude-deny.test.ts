import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { isRecord } from "../lib/guards.ts";
import {
  COMMAND_DENY_RULES,
  ENV_READERS,
  READ_DENY_RULES,
  REQUIRED_DENY_RULES,
  REVIEWED_HOOKS,
  denyRuleProblems,
} from "./claude-deny";

const settings: unknown = JSON.parse(
  readFileSync(resolve(import.meta.dir, "..", "..", ".claude", "settings.json"), "utf8"),
);

function withDeny(deny: string[]) {
  return { permissions: { deny }, hooks: REVIEWED_HOOKS };
}

const HOOKS_PROBLEM =
  ".claude/settings.json: hooks must equal REVIEWED_HOOKS in scripts/gates/claude-deny.ts";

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
// Every non-reader command pattern, spelled out (planning#270): no rule can leave both places unnoticed.
const PINNED_COMMANDS = [
  "git push --force*",
  "git push * --force*",
  "git push -f *",
  "git push * -f",
  "git push * -f *",
  "git push * +*",
  "git push --no-verify*",
  "git push * --no-verify*",
  "git commit --no-verify*",
  "git commit * --no-verify*",
  "git commit -n *",
  "git commit * -n",
  "git commit * -n *",
  "git *core.hooksPath*",
  "git *core.hookspath*",
  "*HK_SKIP_STEPS*",
  "git *commit.gpgsign=false*",
  "git config*commit.gpgsign false*",
  "git *commit.gpgSign=false*",
  "git config*commit.gpgSign false*",
  "git *commit.gpgsign=0*",
  "git config*commit.gpgsign 0*",
  "git *commit.gpgSign=0*",
  "git config*commit.gpgSign 0*",
  "git *commit.gpgsign=no*",
  "git config*commit.gpgsign no*",
  "git *commit.gpgSign=no*",
  "git config*commit.gpgSign no*",
  "git *commit.gpgsign=off*",
  "git config*commit.gpgsign off*",
  "git *commit.gpgSign=off*",
  "git config*commit.gpgSign off*",
  "git config*unset*commit.gpgsign*",
  "git config*unset*commit.gpgSign*",
  "git *--no-gpg-sign*",
  "gh release create*",
  "gh release edit*",
  "gh release delete*",
  "gh pr merge --admin*",
  "gh pr merge * --admin*",
  "gh api *-X PATCH*",
  "gh api *-XPATCH*",
  "gh api *--method PATCH*",
  "gh api *--method=PATCH*",
  "gh api *-X PUT*",
  "gh api *-XPUT*",
  "gh api *--method PUT*",
  "gh api *--method=PUT*",
  "gh api *-X DELETE*",
  "gh api *-XDELETE*",
  "gh api *--method DELETE*",
  "gh api *--method=DELETE*",
  "gh api *-X*POST*rulesets*",
  "gh api *rulesets*-X*POST*",
  "gh api *--method*POST*rulesets*",
  "gh api *rulesets*--method*POST*",
  "gh api *-X*POST*/protection*",
  "gh api */protection*-X*POST*",
  "gh api *--method*POST*/protection*",
  "gh api */protection*--method*POST*",
  "gh repo edit*",
];

test("planning#270 the exported command patterns are exactly the pinned readers and commands", () => {
  const pinned = [
    ...PINNED_READERS.flatMap((reader) => [`${reader} *.env*`, `${reader} *.dev.vars*`]),
    ...PINNED_COMMANDS,
  ];
  expect(new Set(COMMAND_DENY_RULES.map(({ pattern }) => pattern))).toEqual(new Set(pinned));
  expect(COMMAND_DENY_RULES).toHaveLength(pinned.length);
  expect(REQUIRED_DENY_RULES).toHaveLength(READ_DENY_RULES.length + 2 * pinned.length);
});

test("planning#270 unsetting commit.gpgsign is denied in both shell tools", () => {
  for (const key of ["gpgsign", "gpgSign"])
    for (const tool of ["Bash", "PowerShell"])
      expect(REQUIRED_DENY_RULES).toContain(`${tool}(git config*unset*commit.${key}*)`);
});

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
    expect(denyRuleProblems({ permissions, hooks: REVIEWED_HOOKS })).toEqual([
      `.claude/settings.json: permissions may hold only "deny", found "${key}"`,
    ]);
  });

for (const key of ["env", "sandbox"])
  test(`planning#225 a top-level "${key}" beside permissions and hooks fails`, () => {
    expect(denyRuleProblems({ ...withDeny([...REQUIRED_DENY_RULES]), [key]: {} })).toEqual([
      `.claude/settings.json: the top level may hold only "permissions", "hooks", found "${key}"`,
    ]);
  });

test("planning#266 the checked-in hooks are exactly the reviewed Stop hook and bypass guard", () => {
  expect(isRecord(settings) ? settings["hooks"] : undefined).toEqual({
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
  });
});

test("planning#266 a missing, extra or changed hook fails the gate", () => {
  const deny = [...REQUIRED_DENY_RULES];
  const extra = { ...REVIEWED_HOOKS, PostToolUse: REVIEWED_HOOKS.Stop };
  const { Stop: _stop, ...noStop } = REVIEWED_HOOKS;
  const failOpen = {
    ...REVIEWED_HOOKS,
    PreToolUse: [
      {
        ...REVIEWED_HOOKS.PreToolUse[0],
        hooks: [{ ...REVIEWED_HOOKS.PreToolUse[0].hooks[0], onFailure: "continue" }],
      },
    ],
  };
  for (const hooks of [undefined, {}, extra, noStop, failOpen])
    expect(denyRuleProblems({ permissions: { deny }, hooks })).toEqual([HOOKS_PROBLEM]);
});

test("planning#225 a missing deny list, missing permissions or a non-object file fail", () => {
  expect(denyRuleProblems({ permissions: {}, hooks: REVIEWED_HOOKS })).toHaveLength(
    REQUIRED_DENY_RULES.length,
  );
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
