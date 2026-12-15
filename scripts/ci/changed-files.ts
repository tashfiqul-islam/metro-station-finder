import { appendFileSync } from "node:fs";

import { gitChangedPaths, isDocsOnly } from "./reviewer-record.ts";

/**
 * Decides whether a change touches only documentation (METRO-62), so `quality.yml` can skip the
 * browser build, smoke and Cloudflare preview. The allow-list is the one `reviewer-record.ts` already uses
 * for its docs-only marker (`*.md` at the repository root, `docs/**` markdown), so both checks agree.
 *
 * Fail safe: the answer is `true` only for a filtered range (see `filteredRange`) with a non-empty change list
 * that git produced without error and that is entirely on the allow-list. Anything else is `false`, which runs
 * every job.
 */

// planning#260: the all-zero id is what a push that creates a branch reports as `before`; it has no range.
const SHA = /^(?!0{40}$)[0-9a-f]{40}$/u;
/**
 * planning#260: pushes to this ref are path-filtered like pull requests. A push to `main` (the release branch) and a
 * manual run still run everything. Remove with the branch (cutover runbook step 6.3), like the triggers in quality.yml.
 */
export const FILTERED_PUSH_REF = "refs/heads/feature/metro-rebuild";

export interface Deps {
  readonly changedPaths: (base: string, head: string) => string[];
  readonly log: (message: string) => void;
}

/**
 * The commit range to classify: a `pull_request` (base and head of the pull request) or, planning#260, a `push` to
 * `FILTERED_PUSH_REF` (`before` and `after` of the push). `undefined` for any other event, ref or a bad commit id.
 */
function filteredRange(
  env: Readonly<Record<string, string | undefined>>,
): { base: string; head: string } | undefined {
  const event = env["EVENT_NAME"];
  if (event !== "pull_request" && !(event === "push" && env["REF"] === FILTERED_PUSH_REF))
    return undefined;
  const base = env["BASE_SHA"] ?? "";
  const head = env["HEAD_SHA"] ?? "";
  return SHA.test(base) && SHA.test(head) ? { base, head } : undefined;
}

/** `true` only when it is provably safe to skip the build jobs; never throws. */
export function docsOnlyFor(
  env: Readonly<Record<string, string | undefined>>,
  changedPaths: Deps["changedPaths"],
): boolean {
  const range = filteredRange(env);
  if (range === undefined) return false;
  try {
    return isDocsOnly(changedPaths(range.base, range.head));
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
  changedPaths: Deps["changedPaths"],
): boolean {
  const range = filteredRange(env);
  if (range === undefined) return true;
  try {
    const paths = changedPaths(range.base, range.head);
    return paths.length === 0 || paths.some((path) => WEB_PATH.test(path));
  } catch {
    return true;
  }
}

/** Process entry: writes `docs_only` and `web` (`true|false`) to `GITHUB_OUTPUT` (or stdout when unset). */
export function changedFilesMain(
  env: Readonly<Record<string, string | undefined>>,
  deps: Deps = { changedPaths: (base, head) => gitChangedPaths(base, head), log: console.log },
): void {
  const lines = [
    `docs_only=${String(docsOnlyFor(env, deps.changedPaths))}`,
    `web=${String(webFor(env, deps.changedPaths))}`,
  ];
  const file = env["GITHUB_OUTPUT"];
  if (file) appendFileSync(file, `${lines.join("\n")}\n`);
  for (const line of lines) deps.log(line);
}

if (import.meta.main) changedFilesMain(process.env);
