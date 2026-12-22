import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";

import { cleanGitEnv } from "../lib/git-env.ts";
import { isRecord } from "../lib/guards.ts";

/**
 * planning#328: decides whether a change can affect the shipped app (`product`), so `quality.yml` can skip the browser
 * build, smoke and Cloudflare preview for docs, scripts, workflows and tool config. `reviewer-record.ts` uses
 * `touchesProductCode` from here, so the Reviewer record is required only for the apps, the packages and e2e.
 *
 * Fail safe: `product` is `false` only for a filtered range (see `filteredRange`) with a non-empty change list that
 * git produced without error and that is entirely on the non-product allow-list. Anything else is `true`, which runs
 * every job.
 */

const SHA = /^(?!0{40}$)[0-9a-f]{40}$/u;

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

/**
 * planning#328: paths that can change what ships or what the browser jobs run: the apps, the packages, e2e, the build
 * and smoke code they import (`scripts/build`, `scripts/smoke`, `scripts/lib`), the browser install and bundle budget
 * scripts, the Quality workflow that defines the browser jobs, the Playwright config, dependencies and tool versions,
 * and any `package.json`, `tsconfig*.json`, Vite or Wrangler config. Wins over `NON_PRODUCT_PATH`.
 */
const PRODUCT_PATH = new RegExp(
  `^(?:${[
    "apps/",
    "packages/",
    "e2e/",
    "scripts/(?:build|smoke|lib)/",
    String.raw`scripts/ci/install-playwright\.ts$`,
    String.raw`scripts/gates/bundle(?:-budget)?\.ts$`,
    String.raw`\.github/workflows/quality\.yml$`,
    String.raw`playwright\.config\.ts$`,
    String.raw`bun\.lock$`,
    String.raw`bunfig\.toml$`,
    String.raw`mise\.(?:toml|lock)$`,
    String.raw`(?:.*/)?package\.json$`,
    String.raw`(?:.*/)?tsconfig[\w.-]*\.json$`,
    String.raw`(?:.*/)?(?:vite|wrangler)\.config\.[cm]?[jt]s$`,
    String.raw`(?:.*/)?wrangler\.jsonc?$`,
  ].join("|")})`,
  "u",
);

/**
 * planning#328: the allow-list of paths that never reach the shipped app or the browser jobs: docs, repository scripts
 * and GitHub settings outside `PRODUCT_PATH`, agent settings, root markdown and the linters' and editors' config. A
 * change entirely on it runs the full check and scans in `Checks` and skips the build, smoke and preview.
 */
const NON_PRODUCT_PATH = new RegExp(
  `^(?:${[
    "docs/",
    "scripts/",
    // planning#330: per-platform tool lock files; `mise.toml` and `mise.lock` stay product.
    String.raw`\.mise/locks/`,
    String.raw`\.github/`,
    String.raw`\.claude/`,
    String.raw`\.vscode/(?:settings|extensions)\.json$`,
    String.raw`[^/]+\.md$`,
    String.raw`(?:\.editorconfig|\.gitignore|\.gitleaksignore|\.oxfmtrc\.json|\.oxlintrc\.json)$`,
    String.raw`(?:\.dependency-cruiser\.mts|knip\.json|hk\.pkl|LICENSE|vitest\.(?:config|shared)\.ts)$`,
  ].join("|")})`,
  "u",
);

/** planning#328: true unless every path is on `NON_PRODUCT_PATH` and off `PRODUCT_PATH`; an empty change is product. */
export function isProductChange(paths: readonly string[]): boolean {
  return (
    paths.length === 0 ||
    paths.some(
      (path) => path.includes("..") || PRODUCT_PATH.test(path) || !NON_PRODUCT_PATH.test(path),
    )
  );
}

/** planning#328: the code a Reviewer record is required for: the apps, the packages and e2e; an empty change counts. */
export function touchesProductCode(paths: readonly string[]): boolean {
  return (
    paths.length === 0 ||
    paths.some((path) => /^(?:apps|packages|e2e)\//u.test(path) || path.includes(".."))
  );
}

/**
 * planning#328: `false` only when it is provably safe to skip build, smoke and preview: a filtered range (a pull
 * request or, planning#260, a push to `FILTERED_PUSH_REF`) whose change list git produced without error and that
 * `isProductChange` rejects. Every other case is `true`, so the full browser matrix runs.
 */
export function productFor(
  env: Readonly<Record<string, string | undefined>>,
  deps: RangeDeps,
): boolean {
  const range = filteredRange(env, deps);
  if (range === undefined) return true;
  try {
    return isProductChange(deps.changedPaths(range.base, range.head));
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

/** Process entry: writes `product` (`true|false`) to `GITHUB_OUTPUT` (or stdout when unset). */
export function changedFilesMain(
  env: Readonly<Record<string, string | undefined>>,
  deps: Deps = {
    changedPaths: (base, head) => gitChangedPaths(base, head),
    lastGreenPush: () => ghLastGreenPush(env),
    isAncestor: gitIsAncestor,
    log: console.log,
  },
): void {
  const line = `product=${String(productFor(env, deps))}`;
  const file = env["GITHUB_OUTPUT"];
  if (file) appendFileSync(file, `${line}\n`);
  deps.log(line);
}

if (import.meta.main) changedFilesMain(process.env);
