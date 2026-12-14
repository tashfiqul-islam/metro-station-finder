import { appendFileSync } from "node:fs";

import { gitChangedPaths, isDocsOnly } from "./reviewer-record.ts";

/**
 * Decides whether a pull request changes only documentation (METRO-62), so `quality.yml` can skip the
 * browser build, smoke and Cloudflare preview. The allow-list is the one `reviewer-record.ts` already uses
 * for its docs-only marker (`*.md` at the repository root, `docs/**` markdown), so both checks agree.
 *
 * Fail safe: the answer is `true` only for a `pull_request` event with a non-empty change list that git
 * produced without error and that is entirely on the allow-list. Anything else is `false`, which runs
 * every job.
 */

const SHA = /^[0-9a-f]{40}$/u;

export interface Deps {
  readonly changedPaths: (base: string, head: string) => string[];
  readonly log: (message: string) => void;
}

/** `true` only when it is provably safe to skip the build jobs; never throws. */
export function docsOnlyFor(
  env: Readonly<Record<string, string | undefined>>,
  changedPaths: Deps["changedPaths"],
): boolean {
  if (env["EVENT_NAME"] !== "pull_request") return false;
  const base = env["BASE_SHA"] ?? "";
  const head = env["HEAD_SHA"] ?? "";
  if (!SHA.test(base) || !SHA.test(head)) return false;
  try {
    return isDocsOnly(changedPaths(base, head));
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
 * planning#212: `false` only when it is provably safe to run Chromium alone: a `pull_request` event with a
 * non-empty change list that git produced without error and that touches no web path. Every other case
 * (push, dispatch, an unreadable range, an empty diff) is `true`, so the full browser matrix runs.
 */
export function webFor(
  env: Readonly<Record<string, string | undefined>>,
  changedPaths: Deps["changedPaths"],
): boolean {
  if (env["EVENT_NAME"] !== "pull_request") return true;
  const base = env["BASE_SHA"] ?? "";
  const head = env["HEAD_SHA"] ?? "";
  if (!SHA.test(base) || !SHA.test(head)) return true;
  try {
    const paths = changedPaths(base, head);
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
