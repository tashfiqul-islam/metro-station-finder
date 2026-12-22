import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { isRecord } from "../lib/guards.ts";
import {
  COMMAND_DENY_RULES,
  READ_DENY_RULES,
  REQUIRED_DENY_RULES,
  REVIEWED_HOOKS,
  denyRuleProblems,
} from "./claude-deny";

const settings: unknown = JSON.parse(
  readFileSync(resolve(import.meta.dir, "..", "..", ".claude", "settings.json"), "utf8"),
);
const deny = [...REQUIRED_DENY_RULES];
const HOOKS_PROBLEM =
  ".claude/settings.json: hooks must equal REVIEWED_HOOKS in scripts/gates/claude-deny.ts";

// Literal pins, independent of the exported lists: shrinking a list and the file together still fails (planning#270).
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
/** Same members, each once: no list here repeats an entry. */
function expectSame(actual: readonly string[], expected: readonly string[]) {
  expect(new Set(actual)).toEqual(new Set(expected));
  expect(actual).toHaveLength(expected.length);
}
const PINNED_READS = [".env", ".dev.vars"].flatMap((file) =>
  ["./", "/", "**/"].flatMap((anchor) => [`Read(${anchor}${file})`, `Read(${anchor}${file}.*)`]),
);

test("planning#225 planning#270 the checked-in settings pass, and the rules are exactly the pinned ones for both shells", () => {
  expect(denyRuleProblems(settings)).toEqual([]);
  const pinned = [
    ...PINNED_READERS.flatMap((reader) => [`${reader} *.env*`, `${reader} *.dev.vars*`]),
    ...PINNED_COMMANDS,
  ];
  expectSame(
    COMMAND_DENY_RULES.map(({ pattern }) => pattern),
    pinned,
  );
  expect(READ_DENY_RULES).toEqual(PINNED_READS);
  expectSame(REQUIRED_DENY_RULES, [
    ...PINNED_READS,
    ...pinned.flatMap((pattern) => [`Bash(${pattern})`, `PowerShell(${pattern})`]),
  ]);
  for (const { hardRule } of COMMAND_DENY_RULES) expect(hardRule).not.toBe("");
});

test("planning#225 removing any one required deny rule fails the gate naming that rule", () => {
  for (const rule of REQUIRED_DENY_RULES)
    expect(
      denyRuleProblems({
        permissions: { deny: deny.filter((kept) => kept !== rule) },
        hooks: REVIEWED_HOOKS,
      }),
    ).toEqual([`.claude/settings.json: deny rule missing: ${rule}`]);
});

test("planning#225 an extra permissions or top-level key fails", () => {
  for (const key of ["allow", "ask", "defaultMode"])
    expect(denyRuleProblems({ permissions: { deny, [key]: [] }, hooks: REVIEWED_HOOKS })).toEqual([
      `.claude/settings.json: permissions may hold only "deny", found "${key}"`,
    ]);
  for (const key of ["env", "sandbox"])
    expect(denyRuleProblems({ permissions: { deny }, hooks: REVIEWED_HOOKS, [key]: {} })).toEqual([
      `.claude/settings.json: the top level may hold only "permissions", "hooks", found "${key}"`,
    ]);
});

test("planning#225 a missing deny list, missing permissions or a non-object file fail", () => {
  expect(denyRuleProblems({ permissions: {}, hooks: REVIEWED_HOOKS })).toHaveLength(deny.length);
  for (const broken of [{}, { permissions: [] }])
    expect(denyRuleProblems(broken)).toEqual([".claude/settings.json: permissions object missing"]);
  for (const broken of [undefined, [], "x"])
    expect(denyRuleProblems(broken)).toEqual([".claude/settings.json: expected a JSON object"]);
});

const hook = (script: string) => ({
  type: "command",
  command: "mise",
  args: ["exec", "-C", "${CLAUDE_PROJECT_DIR}", "--", "node", `\${CLAUDE_PROJECT_DIR}/${script}`],
});

test("planning#266 the checked-in hooks are exactly the fail-closed bypass guard and the Stop hook", () => {
  expect(isRecord(settings) ? settings["hooks"] : undefined).toEqual({
    PreToolUse: [
      {
        matcher: "Bash|PowerShell",
        hooks: [{ ...hook("scripts/agent-hooks/bypass-guard-hook.ts"), onFailure: "block" }],
      },
    ],
    Stop: [{ hooks: [hook("scripts/agent-hooks/stop-check-fast-hook.ts")] }],
  });
});

test("planning#266 a missing, extra or changed hook fails the gate", () => {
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
  const extra = { ...REVIEWED_HOOKS, PostToolUse: REVIEWED_HOOKS.Stop };
  for (const hooks of [undefined, {}, extra, noStop, failOpen])
    expect(denyRuleProblems({ permissions: { deny }, hooks })).toEqual([HOOKS_PROBLEM]);
});
