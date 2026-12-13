import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { isRecord } from "../lib/guards";
import {
  DEFAULT_SMOKE_PORT,
  freePort,
  parsePort,
  planSmokeRuns,
  portOf,
  resolveSmokePort,
  runSmoke,
  smokeMain,
  smokePort,
} from "./smoke-port";

/** The message a promise rejects with; an empty string means it did not reject. */
async function failure(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : "not an Error";
  }
}

function quietStderr() {
  return jest.spyOn(process.stderr, "write").mockImplementation(() => true);
}

/** A stand-in for the Playwright CLI, written to a temp file; its behaviour is chosen by the first argument. */
async function fakeCli(dir: string): Promise<string> {
  const cli = join(dir, "cli.mjs");
  await writeFile(
    cli,
    `import { appendFileSync } from "node:fs";
const mode = process.argv[3];
if (mode === "--hang") setInterval(() => {}, 1000);
else if (mode === "--log-hang") {
  // METRO-128: records the run, then hangs until the parent forwards a signal.
  appendFileSync(process.env.METRO_SMOKE_LOG, "lab=" + process.env.SMOKE_VITALS_LAB + "\\n");
  setInterval(() => {}, 1000);
} else if (mode === "--log") {
  // METRO-128: records each run (its arguments and whether it is the lab run); the main run fails with 4.
  const lab = process.env.SMOKE_VITALS_LAB;
  appendFileSync(process.env.METRO_SMOKE_LOG, process.argv.slice(4).join(" ") + " lab=" + lab + "\\n");
  process.exit(lab === "1" ? 0 : Number(process.env.METRO_MAIN_EXIT));
} else process.exit(process.argv[2] === "test" && mode === "--x" && process.env.SMOKE_PORT === "4999" ? 0 : 3);`,
  );
  return cli;
}

test("METRO-130 parsePort accepts ports from 1024 to 65535 and rejects everything else", () => {
  expect(parsePort("1024")).toBe(1024);
  expect(parsePort("65535")).toBe(65_535);
  for (const bad of ["0", "80", "1023", "65536", "-1", "4173.5", "abc", "", "1e3", " 4173"]) {
    expect(() => parsePort(bad)).toThrow("SMOKE_PORT must be a whole number from 1024 to 65535");
  }
});

test("METRO-130 smokePort reads SMOKE_PORT and falls back to 4173 when it is unset or empty", () => {
  expect(smokePort({})).toBe(DEFAULT_SMOKE_PORT);
  expect(smokePort({ SMOKE_PORT: "" })).toBe(DEFAULT_SMOKE_PORT);
  expect(smokePort({ SMOKE_PORT: "5000" })).toBe(5000);
  expect(() => smokePort({ SMOKE_PORT: "nope" })).toThrow("SMOKE_PORT must");
});

test("METRO-130 portOf takes the port from an address and refuses a pipe, a string or nothing", () => {
  expect(portOf({ address: "127.0.0.1", family: "IPv4", port: 5555 })).toBe(5555);
  expect(() => portOf(null)).toThrow("did not report a free port");
  expect(() => portOf("/tmp/pipe")).toThrow("did not report a free port");
});

test("METRO-130 freePort returns an unprivileged port that is free until it is held", async () => {
  const port = await freePort();
  expect(port).toBeGreaterThanOrEqual(1024);
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  try {
    // A second server on the same port must fail: freePort handed out a port nobody held.
    const second = createServer();
    const clash = await new Promise<string>((resolve) => {
      second.once("error", (error: NodeJS.ErrnoException) => {
        resolve(error.code ?? "");
      });
      second.listen(port, "127.0.0.1", () => {
        resolve("bound");
      });
    });
    second.close();
    expect(clash).toBe("EADDRINUSE");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("METRO-130 resolveSmokePort honours an explicit port and otherwise picks a free one", async () => {
  expect(await resolveSmokePort({ SMOKE_PORT: "4999" })).toBe(4999);
  expect(await failure(resolveSmokePort({ SMOKE_PORT: "0" }))).toContain("SMOKE_PORT must");
  expect(await resolveSmokePort({})).toBeGreaterThanOrEqual(1024);
  expect(await resolveSmokePort({ SMOKE_PORT: "" })).toBeGreaterThanOrEqual(1024);
});

test("METRO-130 runSmoke hands the child the resolved port, prints it to stderr and returns the exit code", async () => {
  const dir = await mkdtemp(join(tmpdir(), "metro-smoke-port-"));
  const err = quietStderr();
  try {
    const cli = await fakeCli(dir);
    const env = { ...process.env, SMOKE_PORT: "4999" };
    expect(await runSmoke(["--x"], env, cli, process.execPath)).toBe(0);
    expect(await runSmoke(["--y"], env, cli, process.execPath)).toBe(3);
    expect(await runSmoke(["--x"], { ...env, SMOKE_PORT: undefined }, cli, process.execPath)).toBe(
      3,
    );
    expect(err).toHaveBeenCalledWith("smoke port 4999\n");
  } finally {
    err.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
});

test("METRO-130 runSmoke forwards SIGTERM and SIGINT to the child, waits for it and removes its listeners", async () => {
  const dir = await mkdtemp(join(tmpdir(), "metro-smoke-port-"));
  const err = quietStderr();
  try {
    const cli = await fakeCli(dir);
    const env = { ...process.env, SMOKE_PORT: "4999" };
    const before = [process.listenerCount("SIGTERM"), process.listenerCount("SIGINT")];
    for (const signal of ["SIGTERM", "SIGINT"] as const) {
      const run = runSmoke(["--hang"], env, cli, process.execPath);
      // Wait until the run has registered its listener, then give the child time to start.
      while (process.listenerCount(signal) === before[signal === "SIGTERM" ? 0 : 1]) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
      process.emit(signal);
      // The child was killed by the forwarded signal, so the run ends (it would hang for good otherwise) with the
      // conventional exit code of that signal: 128 plus its number (METRO-128).
      expect(await run).toBe(signal === "SIGTERM" ? 143 : 130);
    }
    expect([process.listenerCount("SIGTERM"), process.listenerCount("SIGINT")]).toEqual(before);
  } finally {
    err.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
});

test("METRO-130 runSmoke rejects when the runner cannot be started", async () => {
  const err = quietStderr();
  try {
    const message = await failure(
      runSmoke([], { SMOKE_PORT: "4999" }, "cli.mjs", "metro-no-such-runner"),
    );
    expect(message).not.toBe("");
    expect(process.listenerCount("SIGTERM")).toBe(0);
  } finally {
    err.mockRestore();
  }
});

test("METRO-130 smokeMain returns the exit code and turns a failure into a fixed stderr line", async () => {
  const dir = await mkdtemp(join(tmpdir(), "metro-smoke-port-"));
  const err = quietStderr();
  try {
    const cli = await fakeCli(dir);
    expect(
      await smokeMain(["--x"], { ...process.env, SMOKE_PORT: "4999" }, cli, process.execPath),
    ).toBe(0);
    expect(await smokeMain([], { SMOKE_PORT: "80" }, cli)).toBe(1);
    expect(err).toHaveBeenCalledWith("SMOKE_PORT must be a whole number from 1024 to 65535\n");
    expect(await smokeMain([], { SMOKE_PORT: "4999" }, cli, "metro-no-such-runner")).toBe(1);
    expect(err).toHaveBeenCalledWith("the smoke run could not start\n");
  } finally {
    err.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
});

test("METRO-130 playwright.config.ts builds its origin from SMOKE_PORT", async () => {
  const saved = process.env["SMOKE_PORT"];
  try {
    process.env["SMOKE_PORT"] = "4999";
    const specifier = "../../playwright.config.ts?port=4999";
    const loaded: unknown = await import(specifier);
    const config = JSON.stringify(isRecord(loaded) ? loaded["default"] : undefined);
    expect(config).toContain('"baseURL":"http://127.0.0.1:4999"');
    expect(config).toContain('"url":"http://127.0.0.1:4999"');
  } finally {
    if (saved === undefined) delete process.env["SMOKE_PORT"];
    else process.env["SMOKE_PORT"] = saved;
  }
});

const mainRun = (args: string[]) => ({ args, lab: false });
const labRun = (args: string[]) => ({ args, lab: true });

test("METRO-128 planSmokeRuns adds the lab run to a full run and to nothing else", () => {
  // A full run (no project, shard or file filter) is the main run, then the lab spec alone.
  expect(planSmokeRuns([])).toEqual([mainRun([]), labRun([])]);
  expect(planSmokeRuns(["--shuffle"])).toEqual([mainRun(["--shuffle"]), labRun(["--shuffle"])]);
  expect(planSmokeRuns(["--shuffle", "123"])).toEqual([
    mainRun(["--shuffle", "123"]),
    labRun(["--shuffle", "123"]),
  ]);
  // A subset is only the main run: CI shards must not each repeat the lab spec.
  for (const subset of [
    ["--project=chromium"],
    ["--project", "chromium"],
    ["--shuffle", "--project=firefox", "--shard=1/3"],
    ["--shard=2/3"],
    ["e2e/navigation.e2e.ts"],
    // Any filter is a subset, in either spelling.
    ["--grep=theme"],
    ["--grep", "theme"],
    ["-g", "theme"],
    ["--grep-invert=theme"],
    ["-G=theme"],
    ["--tag=@smoke"],
    ["--only-changed"],
    ["--last-failed"],
    ["--test-list=tests.txt"],
    ["--test-list", "tests.txt"],
    ["--test-list-invert=tests.txt"],
  ]) {
    expect(planSmokeRuns(subset), subset.join(" ")).toEqual([mainRun(subset)]);
  }
  // The explicit flag is only the lab run, whatever else is passed, and is not forwarded to Playwright.
  expect(planSmokeRuns(["--vitals-lab"])).toEqual([labRun([])]);
  expect(planSmokeRuns(["--shuffle", "--vitals-lab", "--project=chromium"])).toEqual([
    labRun(["--shuffle", "--project=chromium"]),
  ]);
  // The lab project or the lab spec file named directly is only the lab run, so it can be run locally by name.
  for (const named of [
    ["--project=vitals-lab"],
    ["--project", "vitals-lab"],
    ["e2e/web-vitals-lab.e2e.ts"],
    ["--shuffle", "e2e\\web-vitals-lab.e2e.ts"],
  ]) {
    expect(planSmokeRuns(named), named.join(" ")).toEqual([labRun(named)]);
  }
});

test("METRO-128 smokeMain runs the lab spec in its own run after the main run, even when the main run fails", async () => {
  const dir = await mkdtemp(join(tmpdir(), "metro-smoke-port-"));
  const err = quietStderr();
  try {
    const cli = await fakeCli(dir);
    const log = join(dir, "runs.log");
    const read = async () => (await Bun.file(log).text()).trimEnd().split("\n");
    const env = (main: number) => ({
      ...process.env,
      SMOKE_PORT: "4999",
      METRO_SMOKE_LOG: log,
      METRO_MAIN_EXIT: String(main),
    });
    expect(await smokeMain(["--log", "--shuffle"], env(0), cli, process.execPath)).toBe(0);
    expect(await read()).toEqual(["--shuffle lab=0", "--shuffle lab=1"]);
    await rm(log);
    // The main run failed: the lab run still happens and the exit code is the failure.
    expect(await smokeMain(["--log"], env(4), cli, process.execPath)).toBe(4);
    expect(await read()).toEqual([" lab=0", " lab=1"]);
    await rm(log);
    // A subset is one run; the explicit flag is one lab run.
    expect(await smokeMain(["--log", "--project=chromium"], env(0), cli, process.execPath)).toBe(0);
    expect(await read()).toEqual(["--project=chromium lab=0"]);
    await rm(log);
    expect(await smokeMain(["--log", "--vitals-lab"], env(4), cli, process.execPath)).toBe(0);
    expect(await read()).toEqual([" lab=1"]);
  } finally {
    err.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
});

test("METRO-128 an interrupted main run stops the plan: no lab run and the signal's exit code", async () => {
  const dir = await mkdtemp(join(tmpdir(), "metro-smoke-port-"));
  const err = quietStderr();
  try {
    const cli = await fakeCli(dir);
    for (const [signal, code] of [
      ["SIGTERM", 143],
      ["SIGINT", 130],
    ] as const) {
      const log = join(dir, `${signal}.log`);
      const env = { ...process.env, SMOKE_PORT: "4999", METRO_SMOKE_LOG: log };
      const before = process.listenerCount(signal);
      const run = smokeMain(["--log-hang"], env, cli, process.execPath);
      // The main child has started once it has written its line (its listener is then registered too).
      while (!(await Bun.file(log).exists()) || process.listenerCount(signal) === before) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      process.emit(signal);
      expect(await run).toBe(code);
      // Only the main run happened.
      expect((await Bun.file(log).text()).trimEnd()).toBe("lab=0");
    }
  } finally {
    err.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
});

/** The config's projects as built for one environment; a distinct specifier gives each its own import. */
async function configFor(ci: string, lab: string): Promise<Record<string, unknown>[]> {
  const saved = { ci: process.env["CI"], lab: process.env["SMOKE_VITALS_LAB"] };
  try {
    process.env["CI"] = ci;
    process.env["SMOKE_VITALS_LAB"] = lab;
    const specifier = `../../playwright.config.ts?ci=${ci}&lab=${lab}`;
    const loaded: unknown = await import(specifier);
    const config = isRecord(loaded) ? loaded["default"] : undefined;
    const projects = isRecord(config) ? config["projects"] : undefined;
    if (!Array.isArray(projects)) throw new Error("the config has no projects");
    return projects.filter(isRecord);
  } finally {
    for (const [key, value] of [
      ["CI", saved.ci],
      ["SMOKE_VITALS_LAB", saved.lab],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("METRO-128 no project of a main run can run the lab spec, and the lab project runs nothing else on one worker", async () => {
  const lab = "**/web-vitals-lab.e2e.ts";
  for (const ci of ["true", "false"]) {
    const projects = await configFor(ci, "0");
    expect(projects.map((project) => project["name"])).toEqual(
      ci === "true" ? ["chromium", "firefox", "webkit", "mobile-chrome"] : ["chromium"],
    );
    for (const project of projects)
      expect([project["testIgnore"]].flat(), String(project["name"])).toContain(lab);
  }
  // The lab run is that one project, with or without CI, limited to one worker.
  for (const ci of ["true", "false"]) {
    const projects = await configFor(ci, "1");
    expect(projects).toHaveLength(1);
    expect(projects[0]?.["name"]).toBe("vitals-lab");
    expect(projects[0]?.["testMatch"]).toBe(lab);
    expect(projects[0]?.["workers"]).toBe(1);
  }
});
