import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * planning#209: install the Playwright browser set of one CI job. `playwright install --with-deps` ran
 * `apt-get update` as root and one hosted run failed on both attempts with `exited with code: 100` because the
 * runner's preinstalled packages.microsoft.com source answered 403 (runs 49187718372 and two earlier). Playwright's
 * browser dependencies are Ubuntu packages, so that source is removed first; the dependency step then gets a bounded
 * retry with backoff on its own (`install-deps`, apt only), and the browser download its own shorter retry. After the
 * last attempt the exit code of the last attempt is returned and its output is already in the log: no
 * continue-on-error, no skipped browser.
 *
 * planning#222: on a hit of the system package cache (keyed by runner image, Playwright version and browser set) the
 * cached `.deb` files are installed with apt from disk, once, with no `apt-get update`, so an Ubuntu mirror outage
 * cannot fail the step. A hit that does not install fails the step: the cache entry is broken and must be deleted
 * (`gh cache delete <key>`), not hidden behind a download. Only a miss fetches from the mirror, with the retries above.
 *
 * The step budget is in this file (`INSTALL_BUDGET_SECONDS`); its test keeps it under the 10 minute step limit.
 */

export const BROWSER_SETS = ["chromium", "firefox", "webkit"] as const;
export const KILL_AFTER_SECONDS = 5;
/** Seconds one attempt may run before `timeout` stops it; a stalled apt fetch took 13 to 20 minutes (METRO-90). */
export const DEPS_ATTEMPT_SECONDS = 100;
export const BROWSER_ATTEMPT_SECONDS = 75;
/** The one install from cached packages: local files only, so no network wait; WebKit's set is the largest. */
export const OFFLINE_ATTEMPT_SECONDS = 90;
/** Pauses between attempts, so the attempt count is one more: dependencies 3 attempts, browsers 2. */
export const DEPS_PAUSES = [10, 30] as const;
export const BROWSER_PAUSES = [5] as const;
/** Allowance for the work between two dependency attempts (stop apt, `dpkg --configure -a`, mirror switch) and before the first. */
/** `dpkg --configure -a` gets its own bound inside the recovery allowance. */
export const DPKG_SECONDS = 10;
export const RECOVERY_SECONDS = 20;
export const PREPARE_SECONDS = 15;

const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);

/** The longest the dependency step can take from the mirror (a cache miss), every attempt running to its limit. */
export const ONLINE_DEPS_SECONDS =
  (DEPS_PAUSES.length + 1) * (DEPS_ATTEMPT_SECONDS + KILL_AFTER_SECONDS) +
  sum(DEPS_PAUSES) +
  DEPS_PAUSES.length * RECOVERY_SECONDS;

/** The longest the whole install can take: a hit or a miss, whichever is longer, every attempt running to its limit. */
export const INSTALL_BUDGET_SECONDS =
  PREPARE_SECONDS +
  Math.max(ONLINE_DEPS_SECONDS, OFFLINE_ATTEMPT_SECONDS + KILL_AFTER_SECONDS) +
  (BROWSER_PAUSES.length + 1) * (BROWSER_ATTEMPT_SECONDS + KILL_AFTER_SECONDS) +
  sum(BROWSER_PAUSES);

export interface Deps {
  /** Runs a command with its output in the log and returns its exit code (1 when it could not start or was signalled). */
  readonly run: (argv: readonly string[]) => number;
  readonly sleep: (seconds: number) => void;
  readonly log: (line: string) => void;
  /** Removes apt sources the install does not need; returns 0 when done. */
  readonly prepare: () => number;
  /** Frees apt after an attempt that was cut or failed, so the next attempt can take the dpkg lock. */
  readonly recover: () => void;
}

/**
 * Runs `argv` up to `pauses.length + 1` times, sleeping `pauses[i]` seconds after the i-th failure, and returns
 * 0 after the first success or the exit code of the last attempt.
 */
export function withRetries(
  deps: Pick<Deps, "run" | "sleep" | "log">,
  name: string,
  argv: readonly string[],
  pauses: readonly number[],
  between: () => void = () => {},
): number {
  const attempts = pauses.length + 1;
  let status = 1;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    status = deps.run(argv);
    if (status === 0) return 0;
    deps.log(
      `::warning::${name} attempt ${String(attempt)} of ${String(attempts)} failed with exit code ${String(status)}`,
    );
    const pause = pauses[attempt - 1];
    if (pause === undefined) break;
    between();
    deps.log(`Waiting ${String(pause)} s before attempt ${String(attempt + 1)}`);
    deps.sleep(pause);
  }
  return status;
}

function limited(seconds: number, argv: readonly string[]): string[] {
  // `timeout` also ends the children of the command; the root apt-get that sudo started is stopped by recover().
  return ["timeout", `--kill-after=${String(KILL_AFTER_SECONDS)}s`, `${String(seconds)}s`, ...argv];
}

/**
 * Installs the OS dependencies, then the browser binaries, of one browser set. Returns the exit code. `cached` is the
 * list of `.deb` files from a system package cache hit, or undefined on a miss.
 */
export function installPlaywright(
  deps: Deps,
  browsers: string,
  cached?: readonly string[],
): number {
  if (!(BROWSER_SETS as readonly string[]).includes(browsers))
    throw new Error(
      `Unknown browser set "${browsers}"; expected one of ${BROWSER_SETS.join(", ")}`,
    );
  const prepared = deps.prepare();
  if (prepared !== 0) return prepared;
  const playwright = ["bun", "run", "playwright"];
  const system =
    cached === undefined
      ? withRetries(
          deps,
          "Playwright system dependencies",
          limited(DEPS_ATTEMPT_SECONDS, [...playwright, "install-deps", browsers]),
          DEPS_PAUSES,
          deps.recover,
        )
      : installCached(deps, cached);
  if (system !== 0) return system;
  return withRetries(
    deps,
    "Playwright browser download",
    limited(BROWSER_ATTEMPT_SECONDS, [...playwright, "install", browsers]),
    BROWSER_PAUSES,
  );
}

function installCached(deps: Pick<Deps, "run" | "log">, cached: readonly string[]): number {
  // An empty hit: the miss that saved it downloaded nothing, because the image already had every package.
  if (cached.length === 0) {
    deps.log("System package cache hit with no packages: the runner image has them all");
    return 0;
  }
  deps.log(`Installing ${String(cached.length)} cached system packages without the mirror`);
  const status = deps.run(
    limited(OFFLINE_ATTEMPT_SECONDS, [
      "sudo",
      "apt-get",
      "install",
      "-y",
      "--no-install-recommends",
      ...cached,
    ]),
  );
  if (status !== 0)
    deps.log(
      `::error::Installing the cached system packages failed with exit code ${String(status)}; delete the system package cache entry of this key and rerun`,
    );
  return status;
}

/** The apt archive directory under `$HOME`: quality.yml points `Dir::Cache::Archives` at it and caches it. */
export const APT_ARCHIVES = "apt-archives";

/** The `.deb` files in a restored apt archive directory, sorted, as absolute paths apt reads as local files. */
export function cachedDebs(dir: string): string[] {
  const debs = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".deb"))
    .map((entry) => join(dir, entry.name));
  debs.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return debs;
}

const MICROSOFT_HOST = "packages.microsoft.com";
export const MIRROR_LIST = "mirror+file:/etc/apt/apt-mirrors.txt";
export const CANONICAL_ARCHIVE = "http://archive.ubuntu.com/ubuntu/";

/** Runs a command with its output in the log and returns its exit code. */
export function runCommand(argv: readonly string[]): number {
  const [program, ...args] = argv;
  const result = spawnSync(program ?? "", args, { stdio: "inherit" });
  // A signal or a program that cannot start has no exit code: count it as a failure.
  return result.status ?? 1;
}

/** Blocks the thread for `seconds` (fractions allowed) without a child process, so it works on every platform. */
export function sleepSeconds(seconds: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, seconds * 1000);
}

function filesMentioning(dir: string, text: string, suffix = ""): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(suffix))
    .map((entry) => join(dir, entry.name))
    .filter((path) => readFileSync(path, "utf8").includes(text));
}

/** The side effects of the install on a runner; `sourcesDir` is `/etc/apt/sources.list.d` in CI. */
export function runnerDeps(
  sourcesDir: string,
  run: Deps["run"] = runCommand,
  sleep: Deps["sleep"] = sleepSeconds,
  log: Deps["log"] = (line) => console.log(line),
): Deps {
  return {
    run,
    sleep,
    log,
    prepare() {
      const sources = filesMentioning(sourcesDir, MICROSOFT_HOST);
      if (sources.length === 0) return 0;
      log(`::notice::Removing the unused ${MICROSOFT_HOST} apt source: ${sources.join(", ")}`);
      return run(["sudo", "rm", "-f", "--", ...sources]);
    },
    recover() {
      // The exit codes are not needed: there may be no apt-get running and nothing half installed.
      run(["sudo", "pkill", "-x", "apt-get"]);
      sleep(3);
      const dpkg = run(limited(DPKG_SECONDS, ["sudo", "dpkg", "--configure", "-a"]));
      if (dpkg !== 0)
        log(
          `::warning::dpkg --configure -a did not finish within ${String(DPKG_SECONDS)} s or failed (exit code ${String(dpkg)}); retrying anyway`,
        );
      // Stalls read in detail ended during the fetch from azure.archive.ubuntu.com (METRO-90); retry from Canonical.
      const mirrored = filesMentioning(sourcesDir, MIRROR_LIST, ".sources");
      if (mirrored.length > 0) {
        run(["sudo", "sed", "-i", `s#${MIRROR_LIST}#${CANONICAL_ARCHIVE}#`, ...mirrored]);
        log("::notice::Retrying the Playwright install from archive.ubuntu.com");
      }
    },
  };
}

export const REFUSAL =
  "install-playwright.ts changes the system with sudo and runs only on a GitHub Actions Linux runner";

export interface Host {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly platform: string;
}

/**
 * The command line: one argument, the browser set. Refuses (exit code 2, before any command runs) outside a
 * GitHub Actions Linux runner, because it calls sudo; also 2 for a bad command line. `APT_CACHE_HIT=true` (the
 * restore step's `cache-hit` output) installs the `.deb` files of `$HOME/apt-archives` instead of fetching them.
 */
export function main(
  args: readonly string[],
  deps: Deps,
  host: Host = { env: process.env, platform: process.platform },
): number {
  if (host.env["GITHUB_ACTIONS"] !== "true" || host.platform !== "linux") {
    console.error(REFUSAL);
    return 2;
  }
  const [browsers, ...extra] = args;
  if (browsers === undefined || extra.length > 0) {
    console.error("usage: node scripts/ci/install-playwright.ts <chromium|firefox|webkit>");
    return 2;
  }
  if (host.env["APT_CACHE_HIT"] !== "true") return installPlaywright(deps, browsers);
  const home = host.env["HOME"];
  if (home === undefined || home === "") {
    console.error(
      "APT_CACHE_HIT is true but HOME is not set, so the apt archive directory is unknown",
    );
    return 2;
  }
  return installPlaywright(deps, browsers, cachedDebs(join(home, APT_ARCHIVES)));
}

const SOURCES_DIR = "/etc/apt/sources.list.d";

if (import.meta.main) process.exitCode = main(process.argv.slice(2), runnerDeps(SOURCES_DIR));
