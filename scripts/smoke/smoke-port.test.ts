import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";

import { createLogger, preview } from "vite";

import { isRecord } from "../lib/guards";
import printSmokePort from "./print-smoke-port";
import {
  parsePort,
  planSmokeRuns,
  portOf,
  previewPort,
  SMOKE_READY,
  smokeMain,
  smokePort,
} from "./smoke-port";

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
if (mode === "--log-hang") {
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

test("METRO-130 the smoke port is 1024 to 65535, SMOKE_PORT wins, else 4173", () => {
  expect(parsePort("1024")).toBe(1024);
  expect(parsePort("65535")).toBe(65_535);
  for (const bad of ["1023", "65536", "4173.5", "abc", "", "1e3", " 4173"]) {
    expect(() => parsePort(bad)).toThrow("SMOKE_PORT must be a whole number from 1024 to 65535");
  }
  expect(smokePort({ SMOKE_PORT: "" })).toBe(4173);
  expect(smokePort({ SMOKE_PORT: "5000" })).toBe(5000);
});

test("METRO-130 smokeMain hands the child an explicit port and turns a failure into a fixed stderr line", async () => {
  const dir = await mkdtemp(join(tmpdir(), "metro-smoke-port-"));
  const err = quietStderr();
  try {
    const cli = await fakeCli(dir);
    const env = { ...process.env, SMOKE_PORT: "4999" };
    expect(await smokeMain(["--x"], env, cli, process.execPath)).toBe(0);
    expect(await smokeMain(["--x"], { ...env, SMOKE_PORT: undefined }, cli, process.execPath)).toBe(
      3,
    );
    expect(await smokeMain([], { SMOKE_PORT: "80" }, cli)).toBe(1);
    expect(err).toHaveBeenCalledWith("SMOKE_PORT must be a whole number from 1024 to 65535\n");
    expect(await smokeMain([], { SMOKE_PORT: "4999" }, cli, "metro-no-such-runner")).toBe(1);
    expect(err).toHaveBeenCalledWith("the smoke run could not start\n");
    expect(process.listenerCount("SIGTERM")).toBe(0);
  } finally {
    err.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
});

const mainRun = (args: string[]) => ({ args, lab: false });
const labRun = (args: string[]) => ({ args, lab: true });

test("METRO-128 planSmokeRuns adds the lab run to a full run and to nothing else", () => {
  // A full run (no project, shard or file filter) is the main run, then the lab spec alone.
  expect(planSmokeRuns(["--shuffle", "123"])).toEqual([
    mainRun(["--shuffle", "123"]),
    labRun(["--shuffle", "123"]),
  ]);
  // A subset is only the main run: CI shards must not each repeat the lab spec.
  for (const subset of [
    ["--project", "chromium"],
    ["--shuffle", "--project=firefox", "--shard=1/3"],
    ["e2e/navigation.e2e.ts"],
    ["-g", "theme"],
    ["--test-list=tests.txt"],
  ]) {
    expect(planSmokeRuns(subset), subset.join(" ")).toEqual([mainRun(subset)]);
  }
  // The explicit flag is only the lab run and is not forwarded; so is the lab project or spec named directly.
  expect(planSmokeRuns(["--shuffle", "--vitals-lab", "--project=chromium"])).toEqual([
    labRun(["--shuffle", "--project=chromium"]),
  ]);
  for (const named of [["--project", "vitals-lab"], ["e2e\\web-vitals-lab.e2e.ts"]]) {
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
    // The main run failed: the lab run still happens and the exit code is the failure.
    expect(await smokeMain(["--log", "--shuffle"], env(4), cli, process.execPath)).toBe(4);
    expect(await read()).toEqual(["--shuffle lab=0", "--shuffle lab=1"]);
    await rm(log);
    expect(await smokeMain(["--log", "--vitals-lab"], env(4), cli, process.execPath)).toBe(0);
    expect(await read()).toEqual([" lab=1"]);
  } finally {
    err.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
});

test("METRO-128 METRO-130 an interrupted main run is forwarded the signal, stops the plan and removes its listeners", async () => {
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
      // The main child has started once it has written its whole line (its listener is then registered too). The file
      // exists before the line is in it (appendFileSync creates it first), so wait for the line, not the file.
      while (
        !(await Bun.file(log).exists()) ||
        !(await Bun.file(log).text()).endsWith("\n") ||
        process.listenerCount(signal) === before
      ) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      process.emit(signal);
      // The child was killed by the forwarded signal: 128 plus the signal number, and no lab run.
      expect(await run).toBe(code);
      expect((await Bun.file(log).text()).trimEnd()).toBe("lab=0");
      expect(process.listenerCount(signal)).toBe(before);
    }
  } finally {
    err.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
});

const apply = (values: Record<string, string | undefined>) => {
  for (const [key, value] of Object.entries(values))
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
};

/**
 * The Playwright config as built with `env` set (undefined removes a variable). A distinct `tag` in the specifier makes
 * each import evaluate the config again; a template specifier also keeps Playwright's DOM types out of this project.
 */
async function loadConfig(
  env: Record<string, string | undefined>,
  tag: string,
): Promise<Record<string, unknown>> {
  const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  apply(env);
  try {
    const loaded: unknown = await import(`../../playwright.config.ts?${tag}`);
    const config = isRecord(loaded) ? loaded["default"] : undefined;
    if (!isRecord(config)) throw new Error("no config");
    return config;
  } finally {
    apply(saved);
  }
}

async function configFor(ci: string, lab: string) {
  const config = await loadConfig(
    { CI: ci, SMOKE_VITALS_LAB: lab, SMOKE_PORT: "4999" },
    `ci=${ci}&lab=${lab}`,
  );
  const projects = config["projects"];
  if (!Array.isArray(projects)) throw new Error("no projects");
  return { text: JSON.stringify(config), projects: (projects as unknown[]).filter(isRecord) };
}

test("METRO-128 METRO-130 no main-run project can run the lab spec, the lab project runs alone on one worker, and the origin uses SMOKE_PORT", async () => {
  const lab = "**/web-vitals-lab.e2e.ts";
  for (const ci of ["true", "false"]) {
    const { text, projects } = await configFor(ci, "0");
    expect(projects.map((project) => project["name"])).toEqual(
      ci === "true" ? ["chromium", "firefox", "webkit", "mobile-chrome"] : ["chromium"],
    );
    for (const project of projects)
      expect([project["testIgnore"]].flat(), String(project["name"])).toContain(lab);
    expect(text).toContain('"baseURL":"http://127.0.0.1:4999"');
    const labProjects = (await configFor(ci, "1")).projects;
    expect(labProjects).toHaveLength(1);
    expect(labProjects[0]).toMatchObject({ name: "vitals-lab", testMatch: lab, workers: 1 });
  }
});

/** A server on a loopback port the OS picks. */
async function listenLoopback(): Promise<Server> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return server;
}

test("planning#278 a port taken before the preview server binds cannot fail the run: the server binds another and Playwright reads it", async () => {
  // Run 49522476549: the runner picked a free port, released it and passed it on; something took it before
  // `vite preview` (strictPort) bound it, and the run failed. Here the test holds a port of its own and the preview
  // server starts from it with the smoke options (previewPort without SMOKE_PORT), so the port is taken for certain.
  let blocker = await listenLoopback();
  // Vite moves to higher ports only, so a blocker on 65535 leaves it nowhere to go: take another port, once.
  if (portOf(blocker.address()) === 65_535) {
    await new Promise<void>((resolve) => blocker.close(() => resolve()));
    blocker = await listenLoopback();
  }
  const options = { ...previewPort({}), port: portOf(blocker.address()) };
  expect(options.port).toBeLessThan(65_535);
  const dir = await mkdtemp(join(tmpdir(), "metro-smoke-port-"));
  const lines: string[] = [];
  const logger = createLogger("info");
  logger.info = (message) => {
    lines.push(message);
  };
  try {
    await mkdir(join(dir, "dist"));
    await writeFile(join(dir, "dist", "index.html"), "<!doctype html><title>t</title>");
    const server = await preview({
      configFile: false,
      root: dir,
      customLogger: logger,
      preview: { host: "127.0.0.1", ...options },
    });
    try {
      server.printUrls();
      const bound = portOf(server.httpServer.address());
      expect(bound).not.toBe(options.port);
      // Playwright strips colour codes, matches SMOKE_READY and exports the named group as SMOKE_PORT.
      const ready = SMOKE_READY.exec(stripVTControlCharacters(lines.join("\n")));
      expect(Number(ready?.groups?.["smoke_port"])).toBe(bound);
    } finally {
      await server.close();
    }
  } finally {
    blocker.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("planning#278 an explicit SMOKE_PORT is used exactly; without one Playwright waits for the bound port", async () => {
  expect(previewPort({ SMOKE_PORT: "4999" })).toEqual({ port: 4999, strictPort: true });
  expect(previewPort({})).toEqual({ port: 4173, strictPort: false });
  const fixed = await configFor("false", "0");
  expect(fixed.text).toContain('"url":"http://127.0.0.1:4999"');
  const server = (await loadConfig({ SMOKE_PORT: undefined }, "port=auto"))["webServer"];
  expect(server).toMatchObject({ wait: { stdout: SMOKE_READY } });
  expect(isRecord(server) && "url" in server).toBe(false);
});

// METRO-182: Playwright's CI guide recommends the `github` reporter on GitHub Actions (failure annotations on the pull
// request). The HTML report stays in both modes because the workflows upload playwright-report/.
const reporter = async (ci?: string) =>
  (await loadConfig({ CI: ci }, `reporter=${String(ci)}`))["reporter"];

test("METRO-182 the reporters are github on CI and the list locally, each with the uploaded HTML report", async () => {
  const html = ["html", { open: "never", outputFolder: "playwright-report" }];
  expect(await reporter("true")).toEqual([["github"], html]);
  expect(await reporter()).toEqual([["list"], html]);
});

test("planning#278 the global setup prints the bound port once and stops a run that has none", async () => {
  expect((await loadConfig({}, "setup"))["globalSetup"]).toBe(
    "./scripts/smoke/print-smoke-port.ts",
  );
  const saved = process.env["SMOKE_PORT"];
  const err = quietStderr();
  try {
    for (const missing of [undefined, ""]) {
      if (missing === undefined) delete process.env["SMOKE_PORT"];
      else process.env["SMOKE_PORT"] = missing;
      expect(() => printSmokePort()).toThrow("the preview server did not report its port");
    }
    expect(err).not.toHaveBeenCalled();
    process.env["SMOKE_PORT"] = "4174";
    printSmokePort();
    expect(err.mock.calls).toEqual([["smoke port 4174\n"]]);
  } finally {
    err.mockRestore();
    if (saved === undefined) delete process.env["SMOKE_PORT"];
    else process.env["SMOKE_PORT"] = saved;
  }
});
