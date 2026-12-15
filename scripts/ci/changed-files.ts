import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";

import { gitChangedPaths, gitProcessEnv, isDocsOnly } from "./reviewer-record.ts";

/**
 * Decides whether a change touches only documentation (METRO-62), so `quality.yml` can skip the
 * browser build, smoke and Cloudflare preview. The allow-list is the one `reviewer-record.ts` already uses
 * for its docs-only marker (`*.md` at the repository root, `docs/**` markdown), so both checks agree.
 *
 * Fail safe: the answer is `true` only for a filtered range (see `filteredRange`) with a non-empty change list
 * that git produced without error and that is entirely on the allow-list. Anything else is `false`, which runs
 * every job.
 */

const SHA = /^(?!0{40}$)[0-9a-f]{40}$/u;
/**
 * planning#260: pushes to this ref are path-filtered like pull requests. A push to `main` (the release branch) and a
 * manual run still run everything. Remove with the branch (cutover runbook step 6.3), like the triggers in quality.yml.
 */
export const FILTERED_PUSH_REF = "refs/heads/feature/metro-rebuild";

export interface Deps {
  readonly changedPaths: (base: string, head: string) => string[];
  /** Head commit of the newest successful Quality `push` run on `FILTERED_PUSH_REF` ("" when none); may throw. */
  readonly lastGreenPush: () => string;
  /** Whether `ancestor` is an ancestor of (or equal to) `head`; may throw. */
  readonly isAncestor: (ancestor: string, head: string) => boolean;
  readonly log: (message: string) => void;
}

export type RangeDeps = Pick<Deps, "changedPaths" | "lastGreenPush" | "isAncestor">;

/**
 * The commit range to classify: a `pull_request` (base and head of the pull request) or, planning#260, a `push` to
 * `FILTERED_PUSH_REF`, from the head of the last green push run to `after`. Anchoring on the last green run, not on
 * `before`, keeps a docs-only push after a red web push from skipping the browsers that are still broken.
 * `undefined` (run everything) for any other event or ref, a bad commit id, a failed or empty lookup, or a green
 * head that is not an ancestor of `after`.
 */
function filteredRange(
  env: Readonly<Record<string, string | undefined>>,
  deps: RangeDeps,
): { base: string; head: string } | undefined {
  const event = env["EVENT_NAME"];
  const head = env["HEAD_SHA"] ?? "";
  if (!SHA.test(head)) return undefined;
  if (event === "pull_request") {
    const base = env["BASE_SHA"] ?? "";
    return SHA.test(base) ? { base, head } : undefined;
  }
  if (event !== "push" || env["REF"] !== FILTERED_PUSH_REF) return undefined;
  try {
    const base = deps.lastGreenPush();
    return SHA.test(base) && deps.isAncestor(base, head) ? { base, head } : undefined;
  } catch {
    return undefined;
  }
}

/** `true` only when it is provably safe to skip the build jobs; never throws. */
export function docsOnlyFor(
  env: Readonly<Record<string, string | undefined>>,
  deps: RangeDeps,
): boolean {
  const range = filteredRange(env, deps);
  if (range === undefined) return false;
  try {
    return isDocsOnly(deps.changedPaths(range.base, range.head));
  } catch {
    return false;
  }
}

/**
 * planning#212: paths the browser matrices test or run through: the web app, the API Worker that serves the built
 * app (headers, routes), e2e, the Playwright config, packages, dependencies, the TypeScript base config, and the
 * smoke job's own code (the browser install script, the smoke runner scripts and the workflow).
 */
const WEB_PATH = new RegExp(
  `^(?:${[
    String.raw`apps/web(?:/|$)`,
    "apps/api/",
    "e2e/",
    "packages/",
    String.raw`playwright\.config\.ts$`,
    String.raw`package\.json$`,
    String.raw`bun\.lock$`,
    String.raw`tsconfig\.base\.json$`,
    String.raw`scripts/ci/install-playwright\.ts$`,
    "scripts/smoke/",
    String.raw`\.github/workflows/quality\.yml$`,
  ].join("|")})`,
  "u",
);

/**
 * planning#212: `false` only when it is provably safe to run Chromium alone: a filtered range (a pull request or,
 * planning#260, a push to `FILTERED_PUSH_REF`) with a non-empty change list that git produced without error and that
 * touches no web path. Every other case (another event or ref, an unreadable range, an empty diff) is `true`, so the
 * full browser matrix runs.
 */
export function webFor(
  env: Readonly<Record<string, string | undefined>>,
  deps: RangeDeps,
): boolean {
  const range = filteredRange(env, deps);
  if (range === undefined) return true;
  try {
    const paths = deps.changedPaths(range.base, range.head);
    return paths.length === 0 || paths.some((path) => WEB_PATH.test(path));
  } catch {
    return true;
  }
}

/** The newest successful `push` run of quality.yml on `FILTERED_PUSH_REF`, read with the job's token (`actions: read`). */
export function ghLastGreenPush(env: Readonly<Record<string, string | undefined>>): string {
  const repository = env["REPOSITORY"] ?? "";
  if (!/^[\w.-]+\/[\w.-]+$/u.test(repository)) throw new Error("REPOSITORY is not owner/name");
  const branch = FILTERED_PUSH_REF.replace("refs/heads/", "");
  return execFileSync(
    "gh",
    [
      "api",
      "--method",
      "GET",
      `repos/${repository}/actions/workflows/quality.yml/runs`,
      "-f",
      `branch=${branch}`,
      "-f",
      "event=push",
      "-f",
      "status=success",
      "-f",
      "per_page=1",
      "--jq",
      ".workflow_runs[0].head_sha // empty",
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();
}

export function gitIsAncestor(ancestor: string, head: string): boolean {
  const result = spawnSync("git", ["merge-base", "--is-ancestor", ancestor, head], {
    encoding: "utf8",
    shell: false,
    env: gitProcessEnv(),
  });
  if (result.error) throw result.error;
  if (result.status === 0) return true;
  if (result.status === 1) return false;
  throw new Error(`git merge-base failed: ${result.stderr.trim()}`);
}

/** Process entry: writes `docs_only` and `web` (`true|false`) to `GITHUB_OUTPUT` (or stdout when unset). */
export function changedFilesMain(
  env: Readonly<Record<string, string | undefined>>,
  deps: Deps = {
    changedPaths: (base, head) => gitChangedPaths(base, head),
    lastGreenPush: () => ghLastGreenPush(env),
    isAncestor: gitIsAncestor,
    log: console.log,
  },
): void {
  // One lookup per run, so both outputs classify the same range (a thrown lookup is replayed, not retried).
  let green: { value: string } | { error: unknown } | undefined;
  const lastGreenPush = (): string => {
    if (green === undefined) {
      try {
        green = { value: deps.lastGreenPush() };
      } catch (error) {
        green = { error };
      }
    }
    if ("error" in green) throw green.error;
    return green.value;
  };
  const range = { ...deps, lastGreenPush };
  const lines = [
    `docs_only=${String(docsOnlyFor(env, range))}`,
    `web=${String(webFor(env, range))}`,
  ];
  const file = env["GITHUB_OUTPUT"];
  if (file) appendFileSync(file, `${lines.join("\n")}\n`);
  for (const line of lines) deps.log(line);
}

if (import.meta.main) changedFilesMain(process.env);
