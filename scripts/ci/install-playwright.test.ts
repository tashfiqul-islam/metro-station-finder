import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  APT_ARCHIVES,
  BROWSER_ATTEMPT_SECONDS,
  cachedDebs,
  DEPS_ATTEMPT_SECONDS,
  type Deps,
  type Host,
  INSTALL_BUDGET_SECONDS,
  installPlaywright,
  main,
  OFFLINE_ATTEMPT_SECONDS,
  ONLINE_DEPS_SECONDS,
  REFUSAL,
  runCommand,
  runnerDeps,
  sleepSeconds,
  withRetries,
} from "./install-playwright";

/** A runner whose commands answer from a script, recording the commands, pauses, hooks and log lines. */
function harness(answer: (argv: readonly string[], call: number) => number, prepared = 0) {
  const events: string[] = [];
  const commands: string[][] = [];
  const deps: Deps = {
    run(argv) {
      commands.push([...argv]);
      const status = answer(argv, commands.length);
      events.push(`run ${argv.slice(5).join(" ")} -> ${String(status)}`);
      return status;
    },
    sleep: (seconds) => void events.push(`sleep ${String(seconds)}`),
    log: (line) => void events.push(line),
    prepare: () => (events.push("prepare"), prepared),
    recover: () => void events.push("recover"),
  };
  return { deps, events, commands };
}

const isDeps = (argv: readonly string[]) => argv.includes("install-deps");
const limited = (seconds: number, ...argv: string[]) => [
  "timeout",
  "--kill-after=5s",
  `${String(seconds)}s`,
  ...argv,
];
const CI: Host = { env: { GITHUB_ACTIONS: "true" }, platform: "linux" };
const MICROSOFT = "deb https://packages.microsoft.com/x y z\n";
const MIRRORED = "URIs: mirror+file:/etc/apt/apt-mirrors.txt\n";

/** Captures console.error while `run` runs. */
function errorsOf(run: () => void): unknown[] {
  const errors: unknown[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => void errors.push(args[0]);
  try {
    run();
  } finally {
    console.error = original;
  }
  return errors;
}

test("planning#209 a transient failure of the dependency step is retried until it succeeds", () => {
  // Exit code 100 is what apt-get update returned in the failed runs.
  const { deps, events } = harness((argv, call) => (isDeps(argv) && call < 3 ? 100 : 0));
  expect(installPlaywright(deps, "chromium")).toBe(0);
  expect(events).toEqual([
    "prepare",
    "run playwright install-deps chromium -> 100",
    "::warning::Playwright system dependencies attempt 1 of 3 failed with exit code 100",
    "recover",
    "Waiting 10 s before attempt 2",
    "sleep 10",
    "run playwright install-deps chromium -> 100",
    "::warning::Playwright system dependencies attempt 2 of 3 failed with exit code 100",
    "recover",
    "Waiting 30 s before attempt 3",
    "sleep 30",
    "run playwright install-deps chromium -> 0",
    "run playwright install chromium -> 0",
  ]);
});

test("planning#209 a persistent dependency failure fails with the last exit code and never reaches the browser download", () => {
  const { deps, commands, events } = harness((argv) => (isDeps(argv) ? 100 : 0));
  expect(installPlaywright(deps, "webkit")).toBe(100);
  expect(commands).toHaveLength(3);
  expect(commands.every(isDeps)).toBe(true);
  // Recovery and a pause happen between attempts only, never after the last one.
  expect(events.filter((line) => line === "recover" || line.startsWith("sleep "))).toEqual([
    "recover",
    "sleep 10",
    "recover",
    "sleep 30",
  ]);
  // withRetries returns the exit code of the last attempt, not the first.
  const codes = [100, 2, 3];
  const quiet = { run: () => codes.shift() ?? 0, sleep: () => {}, log: () => {} };
  expect(withRetries(quiet, "x", ["cmd"], [1, 1])).toBe(3);
});

test("planning#209 the browser download is retried on its own, without the apt recovery", () => {
  const { deps, events, commands } = harness((argv, call) => (!isDeps(argv) && call < 3 ? 1 : 0));
  expect(installPlaywright(deps, "firefox")).toBe(0);
  expect(commands.filter((argv) => !isDeps(argv))).toHaveLength(2);
  expect(events).not.toContain("recover");
  expect(events).toContain("sleep 5");
  const never = harness((argv) => (isDeps(argv) ? 0 : 7));
  expect(installPlaywright(never.deps, "firefox")).toBe(7);
  expect(never.commands.filter((argv) => !isDeps(argv))).toHaveLength(2);
});

test("planning#209 a first-try success runs each command once, cut by timeout, for the browser set asked for", () => {
  const { deps, commands } = harness(() => 0);
  expect(installPlaywright(deps, "webkit")).toBe(0);
  expect(commands).toEqual([
    limited(DEPS_ATTEMPT_SECONDS, "bun", "run", "playwright", "install-deps", "webkit"),
    limited(BROWSER_ATTEMPT_SECONDS, "bun", "run", "playwright", "install", "webkit"),
  ]);
});

test("planning#209 a failed preparation stops the install with its exit code, and an unknown browser set throws", () => {
  const { deps, commands } = harness(() => 0, 1);
  expect(installPlaywright(deps, "chromium")).toBe(1);
  expect(commands).toEqual([]);
  expect(() => installPlaywright(deps, "chromium; rm -rf /")).toThrow('Unknown browser set "');
  expect(() => installPlaywright(deps, "")).toThrow("Unknown browser set");
});

test("planning#209 planning#222 the worst case of a hit or a miss adds up to 575 s, inside the ten minute step limit", () => {
  // prepare 15 + deps 3 x 105 + pauses 40 + recovery 2 x 20 + browsers 2 x 80 + pause 5; a hit is shorter.
  expect(OFFLINE_ATTEMPT_SECONDS + 5).toBeLessThan(ONLINE_DEPS_SECONDS);
  expect(INSTALL_BUDGET_SECONDS).toBe(575);
});

test("planning#209 runCommand returns the exit code, and 1 for a program that cannot start; sleepSeconds waits", () => {
  expect(runCommand(["node", "-e", "process.exit(0)"])).toBe(0);
  expect(runCommand(["node", "-e", "process.exit(100)"])).toBe(100);
  expect(runCommand(["node", "-e", "process.kill(process.pid, 'SIGKILL')"])).not.toBe(0);
  expect(runCommand(["no-such-program-209"])).toBe(1);
  const started = performance.now();
  sleepSeconds(0.05);
  expect(performance.now() - started).toBeGreaterThanOrEqual(45);
});

/** Runs `check` on a temporary sources directory with the given files and a runner that records commands. */
function withSources(
  files: Record<string, string>,
  check: (fixture: {
    dir: string;
    deps: Deps;
    commands: string[][];
    logs: string[];
    sleeps: number[];
  }) => void,
  status: (argv: readonly string[]) => number = () => 0,
) {
  const dir = mkdtempSync(join(tmpdir(), "apt-sources-"));
  try {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    const commands: string[][] = [];
    const logs: string[] = [];
    const sleeps: number[] = [];
    const deps = runnerDeps(
      dir,
      (argv) => (commands.push([...argv]), status(argv)),
      (seconds) => void sleeps.push(seconds),
      (line) => void logs.push(line),
    );
    check({ dir, deps, commands, logs, sleeps });
  } finally {
    rmSync(dir, { recursive: true });
  }
}

test("planning#209 prepare removes only the files of packages.microsoft.com and returns a failed removal", () => {
  const files = { "microsoft-prod.list": MICROSOFT, "ubuntu.sources": MIRRORED };
  withSources(files, ({ dir, deps, commands, logs }) => {
    // Subdirectories are skipped, even ones named like a source file.
    mkdirSync(join(dir, "dir.list"));
    mkdirSync(join(dir, "dir.sources"));
    expect(deps.prepare()).toBe(0);
    expect(commands).toEqual([["sudo", "rm", "-f", "--", join(dir, "microsoft-prod.list")]]);
    expect(logs).toHaveLength(1);
  });
  withSources({ "ubuntu.sources": MIRRORED }, ({ deps, commands }) => {
    expect(deps.prepare()).toBe(0);
    expect(commands).toEqual([]);
  });
  withSources(
    { "m.list": MICROSOFT },
    ({ deps }) => expect(deps.prepare()).toBe(1),
    () => 1,
  );
});

test("planning#209 recover stops apt, repairs dpkg and switches the mirror list once", () => {
  withSources({ "ubuntu.sources": MIRRORED, "copy.list": MIRRORED }, (fixture) => {
    mkdirSync(join(fixture.dir, "dir.sources"));
    fixture.deps.recover();
    expect(fixture.commands).toEqual([
      ["sudo", "pkill", "-x", "apt-get"],
      limited(10, "sudo", "dpkg", "--configure", "-a"),
      [
        "sudo",
        "sed",
        "-i",
        "s#mirror+file:/etc/apt/apt-mirrors.txt#http://archive.ubuntu.com/ubuntu/#",
        join(fixture.dir, "ubuntu.sources"),
      ],
    ]);
    expect(fixture.sleeps).toEqual([3]);
    expect(fixture.logs).toEqual([
      "::notice::Retrying the Playwright install from archive.ubuntu.com",
    ]);
  });
  // A switched mirror is left alone; a failed or cut dpkg is reported and the retry goes on.
  const switched = { "ubuntu.sources": "URIs: http://archive.ubuntu.com/ubuntu/\n" };
  withSources(
    switched,
    ({ deps, commands, logs }) => {
      deps.recover();
      expect(commands).toHaveLength(2);
      expect(logs).toEqual([
        "::warning::dpkg --configure -a did not finish within 10 s or failed (exit code 124); retrying anyway",
      ]);
    },
    (argv) => (argv.includes("dpkg") ? 124 : 0),
  );
});

test("planning#209 main takes exactly one browser set and returns the install exit code", () => {
  const { deps } = harness(() => 0);
  expect(main(["chromium"], deps, CI)).toBe(0);
  expect(main(["chromium"], harness((argv) => (isDeps(argv) ? 100 : 0)).deps, CI)).toBe(100);
  expect(errorsOf(() => expect(main([], deps, CI)).toBe(2))).toHaveLength(1);
  expect(errorsOf(() => expect(main(["chromium", "firefox"], deps, CI)).toBe(2))).toHaveLength(1);
});

test("planning#209 main refuses outside GitHub Actions or off Linux, before any command, sudo included", () => {
  // The default host is this process: it is accepted only on Linux inside GitHub Actions.
  const hosted = process.env["GITHUB_ACTIONS"] === "true" && process.platform === "linux";
  for (const host of [
    undefined,
    { env: {}, platform: "linux" },
    { env: { GITHUB_ACTIONS: "false" }, platform: "linux" },
    { env: { GITHUB_ACTIONS: "true" }, platform: "win32" },
    { env: { GITHUB_ACTIONS: "true" }, platform: "darwin" },
  ] satisfies (Host | undefined)[]) {
    if (host === undefined && hosted) continue;
    // Real runner dependencies over a sources directory that holds a Microsoft source: refusing means no sudo rm.
    withSources({ "m.list": MICROSOFT }, ({ deps, commands }) => {
      expect(errorsOf(() => expect(main(["chromium"], deps, host)).toBe(2))).toEqual([REFUSAL]);
      expect(commands).toEqual([]);
    });
  }
});

test("planning#222 a system package cache hit installs the cached packages once from disk, never from the mirror", () => {
  const { deps, events, commands } = harness(() => 0);
  expect(installPlaywright(deps, "webkit", ["/c/a.deb", "/c/b.deb"])).toBe(0);
  expect(commands).toEqual([
    limited(
      OFFLINE_ATTEMPT_SECONDS,
      "sudo",
      "apt-get",
      "install",
      "-y",
      "--no-install-recommends",
    ).concat("/c/a.deb", "/c/b.deb"),
    limited(BROWSER_ATTEMPT_SECONDS, "bun", "run", "playwright", "install", "webkit"),
  ]);
  expect(events.filter((line) => line === "recover" || line.startsWith("sleep "))).toEqual([]);
  // A failed install from a hit fails the step with its exit code: no mirror fetch, no retry.
  const broken = harness((argv) => (argv.includes("apt-get") ? 100 : 0));
  expect(installPlaywright(broken.deps, "chromium", ["/c/a.deb"])).toBe(100);
  expect(broken.commands).toHaveLength(1);
  expect(broken.events.at(-1)).toBe(
    "::error::Installing the cached system packages failed with exit code 100; delete the system package cache entry of this key and rerun",
  );
  // An empty hit installs no system package and still downloads the browser.
  const empty = harness(() => 0);
  expect(installPlaywright(empty.deps, "firefox", [])).toBe(0);
  expect(empty.commands).toEqual([
    limited(BROWSER_ATTEMPT_SECONDS, "bun", "run", "playwright", "install", "firefox"),
  ]);
  expect(empty.events).toContain(
    "System package cache hit with no packages: the runner image has them all",
  );
});

test("planning#222 main installs the sorted .deb files of $HOME/apt-archives only when APT_CACHE_HIT is exactly true", () => {
  const home = mkdtempSync(join(tmpdir(), "home-"));
  const archives = join(home, APT_ARCHIVES);
  try {
    mkdirSync(archives);
    mkdirSync(join(archives, "partial"));
    mkdirSync(join(archives, "dir.deb"));
    for (const name of ["b.deb", "a.deb", "lock"]) writeFileSync(join(archives, name), "");
    expect(cachedDebs(archives)).toEqual([join(archives, "a.deb"), join(archives, "b.deb")]);
    const env = { GITHUB_ACTIONS: "true", APT_CACHE_HIT: "true", HOME: home };
    const hit = harness(() => 0);
    expect(main(["chromium"], hit.deps, { env, platform: "linux" })).toBe(0);
    expect(hit.commands[0]).toContain(join(archives, "a.deb"));
    expect(hit.commands.some(isDeps)).toBe(false);
    for (const flag of ["false", "", "TRUE"]) {
      const miss = harness(() => 0);
      expect(
        main(["chromium"], miss.deps, { env: { ...env, APT_CACHE_HIT: flag }, platform: "linux" }),
      ).toBe(0);
      expect(miss.commands.some(isDeps)).toBe(true);
    }
    // A hit with no HOME is refused before any command.
    for (const value of [undefined, ""]) {
      const none = harness(() => 0);
      const noHome = { env: { ...env, HOME: value }, platform: "linux" };
      expect(errorsOf(() => expect(main(["chromium"], none.deps, noHome)).toBe(2))).toHaveLength(1);
      expect(none.commands).toEqual([]);
    }
  } finally {
    rmSync(home, { recursive: true });
  }
});
