import { spawn } from "node:child_process";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";

/** The port every smoke consumer used before METRO-130; still the fallback when nothing resolved one. */
export const DEFAULT_SMOKE_PORT = 4173;

type Env = Readonly<Record<string, string | undefined>>;

/** A TCP port from 1024 to 65535 (no privileged ports) from text, or an Error that never echoes the value. */
export function parsePort(raw: string): number {
  const port = Number(raw);
  if (!/^\d+$/u.test(raw) || port < 1024 || port > 65_535) {
    throw new Error("SMOKE_PORT must be a whole number from 1024 to 65535");
  }
  return port;
}

/** The port the preview server, Playwright and the headers spec share: SMOKE_PORT, else the old default. */
export function smokePort(env: Env): number {
  const raw = env["SMOKE_PORT"];
  return raw === undefined || raw === "" ? DEFAULT_SMOKE_PORT : parsePort(raw);
}

/** The port of a listening server's address; a pipe, a string or nothing means the OS gave no port. */
export function portOf(address: string | AddressInfo | null): number {
  if (typeof address !== "object" || address === null) {
    throw new Error("the operating system did not report a free port");
  }
  return address.port;
}

/** Asks the OS for a free loopback port. Another process may take it before the caller binds it. */
export async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  try {
    return portOf(server.address());
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

/**
 * Resolves the run's port once: an explicit SMOKE_PORT wins, otherwise a free one is picked. The caller puts
 * the result in the children's environment, so they all see the same value. The window between picking and
 * binding is small, and the preview server uses strictPort: a clash fails the run loudly, never silently.
 */
export async function resolveSmokePort(env: Env): Promise<number> {
  const raw = env["SMOKE_PORT"];
  return raw === undefined || raw === "" ? freePort() : parsePort(raw);
}

/**
 * Runs `<runner> <cli> test ...args` with the resolved port in its environment; resolves with the exit code.
 * SIGINT and SIGTERM are forwarded to the child, and the parent waits for it, so a killed parent does not
 * leave Playwright and its preview server running on the port.
 */
export async function runSmoke(
  args: readonly string[],
  env: Env,
  cli: string,
  runner = "node",
): Promise<number> {
  const port = await resolveSmokePort(env);
  process.stderr.write(`smoke port ${port}\n`);
  return new Promise<number>((resolve, reject) => {
    const child = spawn(runner, [cli, "test", ...args], {
      env: { ...env, SMOKE_PORT: String(port) },
      stdio: "inherit",
    });
    const forward = (signal: NodeJS.Signals): void => {
      child.kill(signal);
    };
    const onInt = (): void => {
      forward("SIGINT");
    };
    const onTerm = (): void => {
      forward("SIGTERM");
    };
    const release = (): void => {
      process.off("SIGINT", onInt);
      process.off("SIGTERM", onTerm);
    };
    process.on("SIGINT", onInt);
    process.on("SIGTERM", onTerm);
    child.once("error", (error) => {
      release();
      reject(error);
    });
    child.once("close", (code) => {
      release();
      resolve(code ?? 1);
    });
  });
}

/** The flag that asks for the lab web-vitals run alone (the CI step); it is not passed on to Playwright. */
export const LAB_FLAG = "--vitals-lab";

export interface SmokeRun {
  readonly args: readonly string[];
  /** The lab web-vitals project only (`SMOKE_VITALS_LAB=1`), else every other project. */
  readonly lab: boolean;
}

/**
 * METRO-128: the lab web-vitals spec measures LCP, so no other test may share its CPU. It is its own Playwright
 * project in its own invocation (one worker): a full run is the main run, then the lab run; `--vitals-lab` is only
 * the lab run (the CI step, which runs once per CI run); a run narrowed by `--project`, `--shard` or a test-file
 * filter is only the main run, so the sharded CI jobs never repeat the lab spec.
 * shortcut: a flag value in a separate token (`--reporter line`) reads as a file filter and skips the lab run;
 * write `--reporter=line`. A shuffle seed in its own token is recognised.
 */
export function planSmokeRuns(args: readonly string[]): SmokeRun[] {
  const rest = args.filter((arg) => arg !== LAB_FLAG);
  if (rest.length < args.length) return [{ args: rest, lab: true }];
  const subset = rest.some(
    (arg) =>
      /^--(?:project|shard)(?:=|$)/u.test(arg) || !(arg.startsWith("-") || /^\d+$/u.test(arg)),
  );
  return subset
    ? [{ args: rest, lab: false }]
    : [
        { args: rest, lab: false },
        { args: rest, lab: true },
      ];
}

/** The CLI body: the exit code, with only a fixed message on stderr (anything else could carry a path or URL). */
export async function smokeMain(
  args: readonly string[],
  env: Env,
  cli: string,
  runner = "node",
): Promise<number> {
  try {
    // Every run happens, so a failed main run still leaves the lab verdict; the first failure is the exit code.
    let code = 0;
    for (const run of planSmokeRuns(args)) {
      const result = await runSmoke(
        run.args,
        { ...env, SMOKE_VITALS_LAB: run.lab ? "1" : "0" },
        cli,
        runner,
      );
      code ||= result;
    }
    return code;
  } catch (error) {
    const known = error instanceof Error && error.message.startsWith("SMOKE_PORT must");
    process.stderr.write(`${known ? error.message : "the smoke run could not start"}\n`);
    return 1;
  }
}
