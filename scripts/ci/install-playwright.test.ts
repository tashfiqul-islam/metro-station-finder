import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  BROWSER_ATTEMPT_SECONDS,
  BROWSER_PAUSES,
  cachedDebs,
  DEPS_ATTEMPT_SECONDS,
  DEPS_PAUSES,
  INSTALL_BUDGET_SECONDS,
  installPlaywright,
  APT_ARCHIVES,
  main,
  OFFLINE_ATTEMPT_SECONDS,
  ONLINE_DEPS_SECONDS,
  sleepSeconds,
  runCommand,
  REFUSAL,
  type Host,
  runnerDeps,
  withRetries,
  type Deps,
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
    prepare: () => {
      events.push("prepare");
      return prepared;
    },
    recover: () => void events.push("recover"),
  };
  return { deps, events, commands };
}

const isDeps = (argv: readonly string[]) => argv.includes("install-deps");

test("planning#209 a transient failure of the dependency step is retried until it succeeds", () => {
  // Exit code 100 is what apt-get update returned in the failed runs.
  const { deps, events, commands } = harness((argv, call) => (isDeps(argv) && call < 3 ? 100 : 0));
  expect(installPlaywright(deps, "chromium")).toBe(0);
  const deped = commands.filter(isDeps);
  expect(deped).toHaveLength(3);
  expect(commands.filter((argv) => !isDeps(argv))).toHaveLength(1);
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
  expect(commands).toHaveLength(DEPS_PAUSES.length + 1);
  expect(commands.every(isDeps)).toBe(true);
  // Recovery and a sleepSeconds happen between attempts only, never after the last one.
  expect(events.filter((line) => line === "recover")).toHaveLength(DEPS_PAUSES.length);
  expect(events.filter((line) => line.startsWith("sleep "))).toEqual(["sleep 10", "sleep 30"]);
  expect(events.at(-1)).toBe(
    "::warning::Playwright system dependencies attempt 3 of 3 failed with exit code 100",
  );
});

test("planning#209 the browser download is retried on its own, without the apt recovery", () => {
  const { deps, events, commands } = harness((argv, call) => (!isDeps(argv) && call < 3 ? 1 : 0));
  expect(installPlaywright(deps, "firefox")).toBe(0);
  expect(commands.filter((argv) => !isDeps(argv))).toHaveLength(2);
  expect(events.filter((line) => line === "recover")).toEqual([]);
  expect(events).toContain("sleep 5");

  const never = harness((argv) => (isDeps(argv) ? 0 : 7));
  expect(installPlaywright(never.deps, "firefox")).toBe(7);
  expect(never.commands.filter((argv) => !isDeps(argv))).toHaveLength(BROWSER_PAUSES.length + 1);
});

test("planning#209 a first-try success runs each command once, with no sleepSeconds and no recovery", () => {
  const { deps, events } = harness(() => 0);
  expect(installPlaywright(deps, "chromium")).toBe(0);
  expect(events).toEqual([
    "prepare",
    "run playwright install-deps chromium -> 0",
    "run playwright install chromium -> 0",
  ]);
});

test("planning#209 every attempt is cut by timeout, and the browser set is the one asked for", () => {
  const { deps, commands } = harness(() => 0);
  installPlaywright(deps, "webkit");
  expect(commands).toEqual([
    [
      "timeout",
      "--kill-after=5s",
      `${String(DEPS_ATTEMPT_SECONDS)}s`,
      "bun",
      "run",
      "playwright",
      "install-deps",
      "webkit",
    ],
    [
      "timeout",
      "--kill-after=5s",
      `${String(BROWSER_ATTEMPT_SECONDS)}s`,
      "bun",
      "run",
      "playwright",
      "install",
      "webkit",
    ],
  ]);
});

test("planning#209 a failed preparation stops the install with its exit code, and an unknown browser set throws", () => {
  const { deps, commands } = harness(() => 0, 1);
  expect(installPlaywright(deps, "chromium")).toBe(1);
  expect(commands).toEqual([]);
  expect(() => installPlaywright(deps, "chromium; rm -rf /")).toThrow('Unknown browser set "');
  expect(() => installPlaywright(deps, "")).toThrow("Unknown browser set");
});

test("planning#209 withRetries returns the exit code of the last attempt, not the first", () => {
  const codes = [100, 2, 3];
  let call = 0;
  const log: string[] = [];
  const status = withRetries(
    { run: () => codes[call++] ?? 0, sleep: () => {}, log: (line) => void log.push(line) },
    "x",
    ["cmd"],
    [1, 1],
  );
  expect(status).toBe(3);
  expect(call).toBe(3);
});

test("planning#209 the worst case adds up to 575 s, inside the ten minute step limit", () => {
  // prepare 15 + deps 3 x 105 + pauses 40 + recovery 2 x 20 + browsers 2 x 80 + sleepSeconds 5.
  expect(INSTALL_BUDGET_SECONDS).toBe(575);
  expect(INSTALL_BUDGET_SECONDS).toBeLessThan(10 * 60);
});

test("planning#209 runCommand returns the exit code, and 1 for a program that cannot start", () => {
  expect(runCommand(["node", "-e", "process.exit(0)"])).toBe(0);
  expect(runCommand(["node", "-e", "process.exit(100)"])).toBe(100);
  expect(runCommand(["node", "-e", "process.kill(process.pid, 'SIGKILL')"])).not.toBe(0);
  expect(runCommand(["no-such-program-209"])).toBe(1);
});

test("planning#209 sleepSeconds waits for the given time", () => {
  const started = performance.now();
  sleepSeconds(0.05);
  expect(performance.now() - started).toBeGreaterThanOrEqual(45);
});

/** A temporary sources directory with the given files, and a runner that records commands. */
function sourcesFixture(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "apt-sources-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  const commands: string[][] = [];
  const logs: string[] = [];
  const sleeps: number[] = [];
  const deps = runnerDeps(
    dir,
    (argv) => (commands.push([...argv]), 0),
    (seconds) => void sleeps.push(seconds),
    (line) => void logs.push(line),
  );
  return { dir, deps, commands, logs, sleeps };
}

test("planning#209 prepare removes only the sources of packages.microsoft.com", () => {
  const fixture = sourcesFixture({
    "microsoft-prod.list":
      "deb [arch=amd64] https://packages.microsoft.com/ubuntu/24.04/prod noble main\n",
    "ubuntu.sources": "URIs: mirror+file:/etc/apt/apt-mirrors.txt\n",
    "other.list": "deb https://example.invalid/ubuntu noble main\n",
  });
  try {
    expect(fixture.deps.prepare()).toBe(0);
    expect(fixture.commands).toEqual([
      ["sudo", "rm", "-f", "--", join(fixture.dir, "microsoft-prod.list")],
    ]);
    expect(fixture.logs).toHaveLength(1);
  } finally {
    rmSync(fixture.dir, { recursive: true });
  }
});

test("planning#209 prepare does nothing when no source names packages.microsoft.com, and returns a failed removal", () => {
  const none = sourcesFixture({ "ubuntu.sources": "URIs: http://archive.ubuntu.com/ubuntu/\n" });
  try {
    expect(none.deps.prepare()).toBe(0);
    expect(none.commands).toEqual([]);
  } finally {
    rmSync(none.dir, { recursive: true });
  }
  const dir = mkdtempSync(join(tmpdir(), "apt-sources-"));
  try {
    writeFileSync(join(dir, "m.list"), "deb https://packages.microsoft.com/x y z\n");
    expect(
      runnerDeps(
        dir,
        () => 1,
        () => {},
        () => {},
      ).prepare(),
    ).toBe(1);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("planning#209 recover stops apt, repairs dpkg and switches the mirror list once", () => {
  const fixture = sourcesFixture({
    "ubuntu.sources": "URIs: mirror+file:/etc/apt/apt-mirrors.txt\n",
    "copy.list": "mirror+file:/etc/apt/apt-mirrors.txt\n",
  });
  try {
    fixture.deps.recover();
    expect(fixture.commands).toEqual([
      ["sudo", "pkill", "-x", "apt-get"],
      ["timeout", "--kill-after=5s", "10s", "sudo", "dpkg", "--configure", "-a"],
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
  } finally {
    rmSync(fixture.dir, { recursive: true });
  }
});

test("planning#209 recover leaves the mirror alone when it is already switched", () => {
  const fixture = sourcesFixture({ "ubuntu.sources": "URIs: http://archive.ubuntu.com/ubuntu/\n" });
  try {
    fixture.deps.recover();
    expect(fixture.commands).toHaveLength(2);
    expect(fixture.commands.some((argv) => argv.includes("sed"))).toBe(false);
    expect(fixture.logs).toEqual([]);
  } finally {
    rmSync(fixture.dir, { recursive: true });
  }
});

test("planning#209 main takes exactly one browser set and returns the install exit code", () => {
  const { deps } = harness(() => 0);
  const failing = harness((argv) => (isDeps(argv) ? 100 : 0));
  expect(main(["chromium"], deps, CI)).toBe(0);
  expect(main(["chromium"], failing.deps, CI)).toBe(100);
  expect(main([], deps, CI)).toBe(2);
  expect(main(["chromium", "firefox"], deps, CI)).toBe(2);
});

test("planning#209 the runner dependencies default to real commands, a real clock and the console", () => {
  const dir = mkdtempSync(join(tmpdir(), "apt-sources-"));
  try {
    const real = runnerDeps(dir);
    expect(real.run).toBe(runCommand);
    expect(real.sleep).toBe(sleepSeconds);
    expect(() => real.log("")).not.toThrow();
  } finally {
    rmSync(dir, { recursive: true });
  }
});

const CI: Host = { env: { GITHUB_ACTIONS: "true" }, platform: "linux" };

test("planning#209 main refuses outside GitHub Actions or off Linux, before any command, sudo included", () => {
  for (const host of [
    { env: {}, platform: "linux" },
    { env: { GITHUB_ACTIONS: "false" }, platform: "linux" },
    { env: { GITHUB_ACTIONS: "true" }, platform: "win32" },
    { env: { GITHUB_ACTIONS: "true" }, platform: "darwin" },
    { env: {}, platform: "win32" },
  ] satisfies Host[]) {
    // Real runner dependencies over a sources directory that holds a Microsoft source: refusing means no sudo rm.
    const fixture = sourcesFixture({ "m.list": "deb https://packages.microsoft.com/x y z\n" });
    try {
      const errors: unknown[] = [];
      const original = console.error;
      console.error = (...args: unknown[]) => void errors.push(args[0]);
      try {
        expect(main(["chromium"], fixture.deps, host)).toBe(2);
      } finally {
        console.error = original;
      }
      expect(errors).toEqual([REFUSAL]);
      expect(fixture.commands).toEqual([]);
    } finally {
      rmSync(fixture.dir, { recursive: true });
    }
  }
});

test("planning#209 main runs on a GitHub Actions Linux runner, and its default host is the real process", () => {
  const { deps } = harness(() => 0);
  expect(main(["chromium"], deps, CI)).toBe(0);
  // The default host is this process: it is accepted only on Linux inside GitHub Actions.
  const real = process.env["GITHUB_ACTIONS"] === "true" && process.platform === "linux";
  expect(main(["chromium"], deps)).toBe(real ? 0 : 2);
});

test("planning#209 recover bounds dpkg and says so when it fails or is cut", () => {
  const dir = mkdtempSync(join(tmpdir(), "apt-sources-"));
  try {
    const logs: string[] = [];
    runnerDeps(
      dir,
      (argv) => (argv.includes("dpkg") ? 124 : 0),
      () => {},
      (line) => void logs.push(line),
    ).recover();
    expect(logs).toEqual([
      "::warning::dpkg --configure -a did not finish within 10 s or failed (exit code 124); retrying anyway",
    ]);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("planning#209 source scans skip subdirectories, even ones named like a source file", () => {
  const fixture = sourcesFixture({ "real.list": "deb https://packages.microsoft.com/x y z\n" });
  try {
    mkdirSync(join(fixture.dir, "dir.list"));
    mkdirSync(join(fixture.dir, "dir.sources"));
    expect(fixture.deps.prepare()).toBe(0);
    expect(fixture.commands).toEqual([["sudo", "rm", "-f", "--", join(fixture.dir, "real.list")]]);
    fixture.deps.recover();
  } finally {
    rmSync(fixture.dir, { recursive: true });
  }
});

test("planning#222 a system package cache hit installs the cached packages once from disk, never from the mirror", () => {
  const { deps, events, commands } = harness(() => 0);
  expect(installPlaywright(deps, "webkit", ["/c/a.deb", "/c/b.deb"])).toBe(0);
  expect(commands.some(isDeps)).toBe(false);
  expect(commands).toEqual([
    [
      "timeout",
      "--kill-after=5s",
      `${String(OFFLINE_ATTEMPT_SECONDS)}s`,
      "sudo",
      "apt-get",
      "install",
      "-y",
      "--no-install-recommends",
      "/c/a.deb",
      "/c/b.deb",
    ],
    [
      "timeout",
      "--kill-after=5s",
      `${String(BROWSER_ATTEMPT_SECONDS)}s`,
      "bun",
      "run",
      "playwright",
      "install",
      "webkit",
    ],
  ]);
  expect(events.filter((line) => line === "recover" || line.startsWith("sleep "))).toEqual([]);
});

test("planning#222 a failed install from a cache hit fails the step with its exit code, with no mirror fetch and no retry", () => {
  const { deps, events, commands } = harness((argv) => (argv.includes("apt-get") ? 100 : 0));
  expect(installPlaywright(deps, "chromium", ["/c/a.deb"])).toBe(100);
  expect(commands).toHaveLength(1);
  expect(events.at(-1)).toBe(
    "::error::Installing the cached system packages failed with exit code 100; delete the system package cache entry of this key and rerun",
  );
});

test("planning#222 an empty cache hit installs no system package and still downloads the browser", () => {
  const { deps, commands, events } = harness(() => 0);
  expect(installPlaywright(deps, "firefox", [])).toBe(0);
  expect(commands).toHaveLength(1);
  expect(commands[0]).toContain("install");
  expect(commands.some((argv) => argv.includes("apt-get") || isDeps(argv))).toBe(false);
  expect(events).toContain(
    "System package cache hit with no packages: the runner image has them all",
  );
});

test("planning#222 the budget covers the longer of a hit and a miss: the miss, so it stays 575 s", () => {
  expect(OFFLINE_ATTEMPT_SECONDS + 5).toBeLessThan(ONLINE_DEPS_SECONDS);
  expect(INSTALL_BUDGET_SECONDS).toBe(575);
});

test("planning#222 cachedDebs lists only the .deb files of the directory, sorted, as absolute paths", () => {
  const dir = mkdtempSync(join(tmpdir(), "apt-archives-"));
  try {
    for (const name of ["b.deb", "a.deb", "lock", "notes.txt"]) writeFileSync(join(dir, name), "");
    mkdirSync(join(dir, "partial"));
    mkdirSync(join(dir, "dir.deb"));
    expect(cachedDebs(dir)).toEqual([join(dir, "a.deb"), join(dir, "b.deb")]);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("planning#222 main installs from $HOME/apt-archives only when APT_CACHE_HIT is exactly true, and refuses a hit with no HOME", () => {
  const home = mkdtempSync(join(tmpdir(), "home-"));
  try {
    mkdirSync(join(home, APT_ARCHIVES));
    writeFileSync(join(home, APT_ARCHIVES, "x.deb"), "");
    const hit = harness(() => 0);
    const env = { GITHUB_ACTIONS: "true", APT_CACHE_HIT: "true", HOME: home };
    expect(main(["chromium"], hit.deps, { env, platform: "linux" })).toBe(0);
    expect(hit.commands[0]).toContain(join(home, APT_ARCHIVES, "x.deb"));
    expect(hit.commands.some(isDeps)).toBe(false);

    for (const flag of ["false", "", "TRUE"]) {
      const miss = harness(() => 0);
      const missEnv = { ...env, APT_CACHE_HIT: flag };
      expect(main(["chromium"], miss.deps, { env: missEnv, platform: "linux" })).toBe(0);
      expect(miss.commands.some(isDeps)).toBe(true);
    }

    const errors: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => void errors.push(args[0]);
    try {
      for (const value of [undefined, ""]) {
        const none = harness(() => 0);
        const noneEnv = { GITHUB_ACTIONS: "true", APT_CACHE_HIT: "true", HOME: value };
        expect(main(["chromium"], none.deps, { env: noneEnv, platform: "linux" })).toBe(2);
        expect(none.commands).toEqual([]);
      }
    } finally {
      console.error = original;
    }
    expect(errors).toHaveLength(2);
  } finally {
    rmSync(home, { recursive: true });
  }
});
