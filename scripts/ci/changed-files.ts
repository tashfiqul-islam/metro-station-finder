import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";

import { cleanGitEnv } from "../lib/git-env.ts";
import { isRecord } from "../lib/guards.ts";

/**
 * Decides whether a change touches only documentation (METRO-62), so `quality.yml` can skip the
 * browser build, smoke and Cloudflare preview. `reviewer-record.ts` uses the same docs-only and editor-only
 * classifiers (`*.md` at the repository root, `docs/**` markdown; `EDITOR_PATHS`), so both checks agree.
 *
 * Fail safe: the answer is `true` only for a filtered range (see `filteredRange`) with a non-empty change list
 * that git produced without error and that is entirely on the allow-list. Anything else is `false`, which runs
 * every job.
 */

const SHA = /^(?!0{40}$)[0-9a-f]{40}$/u;
const DOCS_PATH = /^(?:docs\/(?:[^/\\]+\/)*[^/\\]+\.md|[^/\\]+\.md)$/u;

/** True only for markdown under `docs/` or at the repository root; an empty change is never docs-only. */
export function isDocsOnly(paths: readonly string[]): boolean {
  return paths.length > 0 && paths.every((path) => DOCS_PATH.test(path) && !path.includes(".."));
}

/** The environment for a git subprocess: no GIT_* redirects and never a GitHub token (GH_TOKEN or GITHUB_TOKEN). */
export function gitProcessEnv(
  base: Readonly<Record<string, string | undefined>> = process.env,
): Record<string, string> {
  const env = cleanGitEnv(base);
  delete env["GH_TOKEN"];
  delete env["GITHUB_TOKEN"];
  return env;
}

/** Changed paths from the merge base to the head; fails visibly when git cannot answer. */
export function gitChangedPaths(base: string, head: string, cwd?: string): string[] {
  // --no-renames lists the old path of a move too, so a code file renamed into docs/ still counts as code.
  const result = spawnSync(
    "git",
    ["diff", "--name-only", "--no-renames", "-z", `${base}...${head}`, "--"],
    { encoding: "utf8", shell: false, env: gitProcessEnv(), ...(cwd === undefined ? {} : { cwd }) },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`git diff failed: ${result.stderr.trim()}`);
  return result.stdout.split("\0").filter((path) => path !== "");
}
/**
 * planning#260: pushes to this ref are path-filtered like pull requests. planning#282: `main` is the integration branch
 * since the early default-branch switch, so its pushes are filtered; a push to any other ref and a manual run still run
 * everything.
 */
export const FILTERED_PUSH_REF = "refs/heads/main";

export interface Deps {
  readonly changedPaths: (base: string, head: string) => string[];
  /** Head commit of the newest successful Quality `push` run on `FILTERED_PUSH_REF` ("" when none); may throw. */
  readonly lastGreenPush: () => string;
  /** Whether `ancestor` is an ancestor of (or equal to) `head`; may throw. */
  readonly isAncestor: (ancestor: string, head: string) => boolean;
  readonly log: (message: string) => void;
}

export type RangeDeps = Pick<Deps, "changedPaths" | "lastGreenPush" | "isAncestor" | "log">;

/**
 * planning#271: the fixed line logged on each fallback to a full run, so a permanent fault cannot silently turn off
 * filtering. Fixed text only: an error's message can carry a URL or a token scope, so it is never logged.
 */
export const FALLBACK = {
  lookupFailed: "push range lookup failed; running every browser",
  noGreenRun: "push range lookup found no green push run; running every browser",
  notAncestor: "last green push is not an ancestor of this push; running every browser",
  ancestryFailed: "push range ancestry check failed; running every browser",
  diffFailed: "changed paths diff failed; running every browser",
} as const;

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
  let base: string;
  try {
    base = deps.lastGreenPush();
  } catch {
    deps.log(FALLBACK.lookupFailed);
    return undefined;
  }
  if (!SHA.test(base)) {
    deps.log(FALLBACK.noGreenRun);
    return undefined;
  }
  try {
    if (deps.isAncestor(base, head)) return { base, head };
    deps.log(FALLBACK.notAncestor);
  } catch {
    deps.log(FALLBACK.ancestryFailed);
  }
  return undefined;
}

/** `true` only when a filtered range's change list was read without error and `accept` takes it; never throws. */
function rangeAccepted(
  env: Readonly<Record<string, string | undefined>>,
  deps: RangeDeps,
  accept: (paths: readonly string[]) => boolean,
): boolean {
  const range = filteredRange(env, deps);
  if (range === undefined) return false;
  try {
    return accept(deps.changedPaths(range.base, range.head));
  } catch {
    deps.log(FALLBACK.diffFailed);
    return false;
  }
}

/** `true` only when it is provably safe to skip the build jobs; never throws. */
export function docsOnlyFor(
  env: Readonly<Record<string, string | undefined>>,
  deps: RangeDeps,
): boolean {
  return rangeAccepted(env, deps, isDocsOnly);
}

/**
 * planning#318: editor settings that never reach the build, the tests or the runtime. `.vscode/tasks.json` and
 * `.vscode/launch.json` run commands, so they are not on the list. `.editorconfig` can change formatting, which
 * `check:fast` (still run for an editor-only change) checks.
 */
const EDITOR_PATHS: ReadonlySet<string> = new Set([
  ".vscode/settings.json",
  ".vscode/extensions.json",
  ".editorconfig",
]);

/** planning#318: true only for a non-empty change list entirely on `EDITOR_PATHS`. */
export function isEditorOnly(paths: readonly string[]): boolean {
  return paths.length > 0 && paths.every((path) => EDITOR_PATHS.has(path));
}

/**
 * planning#318: `true` only for a filtered range with a non-empty change list, read without error, that is entirely on
 * `EDITOR_PATHS`; `quality.yml` then runs `check:fast` and the scans in `Checks` and skips the build, the full check
 * and the preview. Every other case is `false`, which runs everything. planning#322: the Reviewer record exempts the
 * same changes through `isEditorOnly`.
 */
export function editorOnlyFor(
  env: Readonly<Record<string, string | undefined>>,
  deps: RangeDeps,
): boolean {
  return rangeAccepted(env, deps, isEditorOnly);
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
    deps.log(FALLBACK.diffFailed);
    return true;
  }
}

const FILTERED_BRANCH = FILTERED_PUSH_REF.replace("refs/heads/", "");

/** The raw API answer listing recent successful `push` runs of quality.yml on `FILTERED_PUSH_REF` (job token, `actions: read`). */
export function ghGreenPushRuns(env: Readonly<Record<string, string | undefined>>): string {
  const repository = env["REPOSITORY"] ?? "";
  if (!/^[\w.-]+\/[\w.-]+$/u.test(repository)) throw new Error("REPOSITORY is not owner/name");
  return execFileSync(
    "gh",
    [
      "api",
      "--method",
      "GET",
      `repos/${repository}/actions/workflows/quality.yml/runs`,
      "-f",
      `branch=${FILTERED_BRANCH}`,
      "-f",
      "event=push",
      "-f",
      "status=success",
      "-f",
      "per_page=20",
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
}

/**
 * planning#271: the head of the newest listed run that is a successful push on `FILTERED_PUSH_REF` ("" when none).
 * The API filters are checked again here, so a filter that misbehaved cannot make a failed run the anchor. The check
 * runs in this process, not in gh's `--jq`, so a stand-in gh can prove it. Throws on an answer with no run list.
 */
export function ghLastGreenPush(env: Readonly<Record<string, string | undefined>>): string {
  const body: unknown = JSON.parse(ghGreenPushRuns(env));
  const runs = isRecord(body) ? body["workflow_runs"] : undefined;
  if (!Array.isArray(runs)) throw new Error("the runs answer has no workflow_runs list");
  const green: unknown = runs.find(
    (run) =>
      isRecord(run) &&
      run["conclusion"] === "success" &&
      run["event"] === "push" &&
      run["head_branch"] === FILTERED_BRANCH,
  );
  return isRecord(green) && typeof green["head_sha"] === "string" ? green["head_sha"] : "";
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

/**
 * Process entry: writes `docs_only`, `web` and `editor_only` (`true|false`) to `GITHUB_OUTPUT` (or stdout when unset).
 */
export function changedFilesMain(
  env: Readonly<Record<string, string | undefined>>,
  deps: Deps = {
    changedPaths: (base, head) => gitChangedPaths(base, head),
    lastGreenPush: () => ghLastGreenPush(env),
    isAncestor: gitIsAncestor,
    log: console.log,
  },
): void {
  // One lookup per run, so all outputs classify the same range (a thrown lookup is replayed, not retried).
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
  // All outputs classify the same range, so each fallback reason is logged once, not once per output.
  const logged = new Set<string>();
  const log = (message: string): void => {
    if (logged.has(message)) return;
    logged.add(message);
    deps.log(message);
  };
  const range = { ...deps, lastGreenPush, log };
  const lines = [
    `docs_only=${String(docsOnlyFor(env, range))}`,
    `web=${String(webFor(env, range))}`,
    `editor_only=${String(editorOnlyFor(env, range))}`,
  ];
  const file = env["GITHUB_OUTPUT"];
  if (file) appendFileSync(file, `${lines.join("\n")}\n`);
  for (const line of lines) deps.log(line);
}

if (import.meta.main) changedFilesMain(process.env);
