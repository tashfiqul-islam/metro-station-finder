import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { bypassReason, guardMain } from "./bypass-guard";
import { nodePinProblem, pinnedNode } from "./node-pin";
import { type CheckRun, runCheck, stopDecision, stopMain } from "./stop-check-fast";

const PIN = "26.15.0";

function preToolUse(command: unknown) {
  return JSON.stringify({
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command },
  });
}

function checkRun(overrides: Partial<CheckRun>): CheckRun {
  return { status: 0, signal: null, errorCode: undefined, output: "", ...overrides };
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
  expect(guardMain(preToolUse("git -C . commit --no-verify"), PIN, PIN)).toBe(2);
  expect(guardMain(preToolUse("git status"), PIN, PIN)).toBe(0);
  expect(() => guardMain(preToolUse(42), PIN, PIN)).toThrow("tool_input.command");
  expect(() => guardMain("not json", PIN, PIN)).toThrow(SyntaxError);
});

test("planning#266 the guard never writes stdout, so it can never return an allow decision", () => {
  const write = jest.spyOn(process.stdout, "write");
  const log = jest.spyOn(console, "log");
  try {
    guardMain(preToolUse("git -C . commit --no-verify"), PIN, PIN);
    guardMain(preToolUse("git status"), PIN, PIN);
    guardMain(preToolUse("git status"), "24.1.0", PIN);
    expect(write).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  } finally {
    write.mockRestore();
    log.mockRestore();
  }
});

test("planning#266 on a Node other than the pin, the guard blocks and the Stop hook only reports", () => {
  expect(nodePinProblem(PIN, PIN)).toBeUndefined();
  expect(nodePinProblem("24.1.0", PIN)).toBe(
    "Agent hook needs Node 26.15.0 (package.json engines) but got 24.1.0. Run the documented mise setup.",
  );
  expect(guardMain(preToolUse("git status"), "24.1.0", PIN)).toBe(2);
  // Exit 1, not 2: a blocked stop would retry on the same wrong Node and loop.
  const run = jest.fn(() => checkRun({}));
  expect(stopMain("{}", "22.18.0", PIN, run)).toBe(1);
  expect(run).not.toHaveBeenCalled();
});

test("planning#266 the real entry files run through mise exec with stdin", () => {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  function runEntry(file: string, input: string) {
    const result = spawnSync(
      "mise",
      ["exec", "-C", root, "--", "node", join(root, "scripts", "agent-hooks", file)],
      {
        input,
        encoding: "utf8",
      },
    );
    // No skip: a missing mise fails here, visibly.
    expect(result.error).toBeUndefined();
    return result;
  }
  expect(runEntry("bypass-guard-hook.ts", preToolUse("git -C . commit --no-verify")).status).toBe(
    2,
  );
  expect(runEntry("bypass-guard-hook.ts", preToolUse("git status")).status).toBe(0);
  const malformed = runEntry("bypass-guard-hook.ts", "not json");
  expect(malformed.status).toBe(2);
  expect(malformed.stderr).toContain("Bypass guard failed, so the call is blocked (planning#266).");
  expect(malformed.stderr).not.toContain("SyntaxError");
  // Malformed stdin makes the Stop entry run, crash and report without running check:fast.
  const stop = runEntry("stop-check-fast-hook.ts", "not json");
  expect(stop.status).toBe(1);
  expect(stop.stderr).toContain("Stop hook crashed before check:fast finished");
  expect(stop.stderr).not.toContain("SyntaxError");
});

test("planning#266 runCheck spawns the command and keeps status, output and only the error code", () => {
  // exitCode, not exit(): Windows pipe writes are asynchronous and exit() can drop them.
  const script =
    "process.stdout.write('out\\n'); process.stderr.write('err\\n'); process.exitCode = 3";
  expect(runCheck(process.execPath, ["-e", script])).toEqual({
    status: 3,
    signal: null,
    errorCode: undefined,
    output: "out\nerr\n",
  });
  expect(runCheck(process.execPath, ["-e", "process.exit(0)"]).status).toBe(0);
  const missing = runCheck("metro-no-such-command-266", []);
  expect(missing.errorCode).toBe("ENOENT");
  expect(stopDecision(missing, false).lines).toEqual([
    "Stop hook: could not start mise exec -- bun run check:fast (ENOENT).",
  ]);
});

test("planning#266 the engines pin the hooks assert is the Node that mise exec supplies", () => {
  const mise = readFileSync(new URL("../../mise.toml", import.meta.url), "utf8");
  const pinLine = /^node = "[^"]+"$/mu.exec(mise)?.[0] ?? "mise.toml has no node pin";
  expect(`node = "${pinnedNode()}"`).toBe(pinLine);
});

test("planning#266 the hook entry files call main unconditionally", () => {
  for (const [file, main] of [
    ["bypass-guard-hook.ts", "guardMain"],
    ["stop-check-fast-hook.ts", "stopMain"],
  ] as const) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    expect(source).not.toContain("if (import.meta.main");
    expect(source).toContain(
      `process.exitCode = ${main}(readFileSync(0, "utf8"), process.versions.node);`,
    );
  }
});

test("planning#266 the Stop hook blocks the first failure and only reports a repeat", () => {
  const failed = checkRun({ status: 1, output: "a\nerror: lint failed\n" });
  expect(stopDecision(checkRun({}), false)).toEqual({ code: 0, lines: [] });
  expect(stopDecision(checkRun({}), true)).toEqual({ code: 0, lines: [] });
  expect(stopDecision(failed, false)).toEqual({
    code: 2,
    lines: [
      "check:fast failed (exit 1). Report it; fix it only if your task allows edits.",
      "a",
      "error: lint failed",
    ],
  });
  expect(stopDecision(failed, true).code).toBe(1);
  expect(stopMain(JSON.stringify({ stop_hook_active: false }), PIN, PIN, () => failed)).toBe(2);
  expect(stopMain(JSON.stringify({ stop_hook_active: true }), PIN, PIN, () => failed)).toBe(1);
});

test("planning#266 a killed or over-buffer check blocks; a spawn failure reports only its code", () => {
  const killed = stopDecision(checkRun({ status: null, signal: "SIGTERM" }), false);
  expect(killed.code).toBe(2);
  expect(killed.lines[0]).toBe(
    "check:fast failed (killed by SIGTERM). Report it; fix it only if your task allows edits.",
  );
  const overflow = stopDecision(checkRun({ status: null, errorCode: "ENOBUFS" }), false);
  expect(overflow.code).toBe(2);
  expect(overflow.lines[0]).toContain("output over the buffer");
  expect(stopDecision(checkRun({ status: null, errorCode: "ENOENT" }), false)).toEqual({
    code: 1,
    lines: ["Stop hook: could not start mise exec -- bun run check:fast (ENOENT)."],
  });
});
