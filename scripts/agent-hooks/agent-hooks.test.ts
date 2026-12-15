import { bypassReason, guardMain } from "./bypass-guard";
import { stopExitCode } from "./stop-check-fast";

function preToolUse(command: unknown) {
  return JSON.stringify({
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command },
  });
}

test("planning#266 the guard blocks bypass spellings that the prefix deny rules miss", () => {
  for (const command of [
    "git -C . commit --no-verify -m x",
    "sh -c 'git push --no-verify'",
    "git commit --no-veri -m x",
    "git commit -m x --NO-VERIFY",
    "$env:HK_SKIP_STEPS = 'lint'",
    "export hk_skip_steps=lint",
    "git -C . config core.hooksPath /dev/null",
    "git -c core.HOOKSPATH=x commit -m y",
  ])
    expect(bypassReason(command)).toBeDefined();
});

test("planning#266 the guard lets ordinary commands through", () => {
  for (const command of [
    "git commit -m 'fix: a thing'",
    "git commit --no-verbose -m x",
    "git push origin HEAD",
    "bun run check:fast",
  ])
    expect(bypassReason(command)).toBeUndefined();
});

test("planning#266 the guard exits 2 on a bypass, 0 otherwise, and throws on bad input", () => {
  expect(guardMain(preToolUse("git -C . commit --no-verify"))).toBe(2);
  expect(guardMain(preToolUse("git status"))).toBe(0);
  expect(() => guardMain(preToolUse(42))).toThrow("tool_input.command");
  expect(() => guardMain("not json")).toThrow(SyntaxError);
});

test("planning#266 the Stop hook blocks the first failure and only reports a repeat", () => {
  expect(stopExitCode(true, false)).toBe(0);
  expect(stopExitCode(true, true)).toBe(0);
  expect(stopExitCode(false, false)).toBe(2);
  expect(stopExitCode(false, true)).toBe(1);
});
