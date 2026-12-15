import { spawn } from "node:child_process";
import type { AddressInfo } from "node:net";
import { constants } from "node:os";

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

/**
 * The smoke origin's port: SMOKE_PORT, else 4173. Without an explicit SMOKE_PORT the Playwright main process sees
 * 4173 here, and its workers see the port the preview server bound, which `webServer.wait` stored in SMOKE_PORT
 * (planning#278). `smoke:live` sets SMOKE_PORT, so it always gets that exact port.
 */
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

/**
 * planning#278: the preview server's port options. An explicit SMOKE_PORT is used exactly (strictPort: a clash fails
 * loudly, and the live check's key lists only that origin). Without one, `vite preview` binds the first free port
 * from 4173 itself, moving on when a bind fails, and Playwright reads the bound port from SMOKE_READY. No port is
 * picked ahead of the bind, so a port taken in between cannot fail the run (it did in run 49522476549).
 */
export function previewPort(env: Env): { port: number; strictPort: boolean } {
  const raw = env["SMOKE_PORT"];
  return raw === undefined || raw === ""
    ? { port: DEFAULT_SMOKE_PORT, strictPort: false }
    : { port: parsePort(raw), strictPort: true };
}

/**
 * Vite's "Local:" line, which it prints once the preview server listens. Playwright's `webServer.wait` strips colour
 * codes, waits for this and stores the named group as `process.env.SMOKE_PORT`, which its workers inherit.
 */
export const SMOKE_READY = /Local:\s+http:\/\/127\.0\.0\.1:(?<smoke_port>\d+)\//u;

/** How a smoke child ended: its exit code, and whether a signal (forwarded to it or its own) ended it. */
export interface SmokeOutcome {
  readonly code: number;
  readonly interrupted: boolean;
}

/**
 * Runs `<runner> <cli> test ...args`; resolves with how it ended. An explicit SMOKE_PORT reaches the child through
 * its environment; otherwise the preview server picks its own port (planning#278, see previewPort).
 * SIGINT and SIGTERM are forwarded to the child, and the parent waits for it, so a killed parent does not
 * leave Playwright and its preview server running on the port. A run that ended from a signal is `interrupted`
 * and its code is the conventional 128 plus the signal number (METRO-128: the caller then stops).
 */
export function spawnSmoke(
  args: readonly string[],
  env: Env,
  cli: string,
  runner = "node",
): Promise<SmokeOutcome> {
  return new Promise<SmokeOutcome>((resolve, reject) => {
    const child = spawn(runner, [cli, "test", ...args], {
      env,
      stdio: "inherit",
    });
    let forwarded: NodeJS.Signals | undefined;
    const forward = (signal: NodeJS.Signals): void => {
      forwarded = signal;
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
    child.once("close", (code, signal) => {
      release();
      const ended = forwarded ?? signal;
      resolve(
        ended === null || ended === undefined
          ? { code: code ?? 1, interrupted: false }
          : { code: 128 + constants.signals[ended], interrupted: true },
      );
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

/** Playwright options and flags that choose which tests run; a run with one is a subset. */
const FILTER_FLAG =
  /^(?:--(?:project|shard|grep|grep-invert|tag|only-changed|last-failed|test-list|test-list-invert)|-[gG])(?:=|$)/u;

/** An argument that names the lab project or the lab spec file. */
function namesLab(arg: string): boolean {
  return arg === "--project=vitals-lab" || arg === "vitals-lab" || arg.includes("web-vitals-lab");
}

/**
 * METRO-128: the lab web-vitals spec measures LCP, so no other test may share its CPU. It is its own Playwright
 * project in its own invocation (one worker). A full run is the main run, then the lab run. `--vitals-lab` (the
 * CI step, once per CI run), `--project=vitals-lab` or the lab spec's path is only the lab run. A run narrowed by
 * any other filter (`--project`, `--shard`, `--grep`, a test-file path) is only the main run, so the sharded CI
 * jobs never repeat the lab spec.
 * shortcut: a flag value in a separate token (`--reporter line`) reads as a file filter and skips the lab run;
 * write `--reporter=line`. A shuffle seed in its own token is recognised.
 */
export function planSmokeRuns(args: readonly string[]): SmokeRun[] {
  const rest = args.filter((arg) => arg !== LAB_FLAG);
  if (rest.length < args.length || rest.some(namesLab)) return [{ args: rest, lab: true }];
  const subset = rest.some(
    (arg) => FILTER_FLAG.test(arg) || !(arg.startsWith("-") || /^\d+$/u.test(arg)),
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
    // A bad SMOKE_PORT fails here with the fixed message, before Playwright starts.
    smokePort(env);
    // Every run happens, so a failed main run still leaves the lab verdict; the first failure is the exit code.
    let code = 0;
    for (const run of planSmokeRuns(args)) {
      const result = await spawnSmoke(
        run.args,
        { ...env, SMOKE_VITALS_LAB: run.lab ? "1" : "0" },
        cli,
        runner,
      );
      // A signal (Ctrl-C, a CI cancel) ends the whole plan: the user asked to stop, so no lab run follows.
      if (result.interrupted) return result.code;
      code ||= result.code;
    }
    return code;
  } catch (error) {
    const known = error instanceof Error && error.message.startsWith("SMOKE_PORT must");
    process.stderr.write(`${known ? error.message : "the smoke run could not start"}\n`);
    return 1;
  }
}
