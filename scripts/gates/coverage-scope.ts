import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { cleanGitEnv } from "../lib/git-env.ts";

/**
 * A per-file coverage gate only measures files that some test loads. This check closes that gap for product
 * source: every tracked non-test file under `apps/*\/src` and `packages/*\/src` must appear in
 * `coverage/vitest/lcov.info` (one Vitest istanbul run: `apps/api` in workerd, `apps/web` in happy-dom,
 * `packages/core` and `packages/contracts` in node, ADR-0016), except the documented exemptions below. Bun runs
 * only `scripts/`, which is not product source, so its report is not read.
 */
export const EXEMPT_PRODUCT_SOURCES: readonly (readonly [string, string])[] = [
  [
    "packages/core/src/fares/fare-matrix.ts",
    "Type-only module with no executable code, so there is nothing to measure.",
  ],
  [
    "packages/core/src/index.ts",
    "Re-export barrel: istanbul counts no statement for `export ... from`, so it never appears in the report. A test guards that it holds nothing else.",
  ],
];

const PRODUCT = /^(?:apps|packages)\/[^/]+\/src\/.+\.tsx?$/u;

export function isProductSource(file: string): boolean {
  return PRODUCT.test(file) && !/\.test\.tsx?$/u.test(file) && !file.endsWith(".d.ts");
}

function normalize(path: string): string {
  return path.replaceAll("\\", "/");
}

/** Product source files absent from the lcov report and not exempt. */
export function unmeasuredProductSources(
  lcov: string,
  files: readonly string[],
  exempt: readonly string[] = EXEMPT_PRODUCT_SOURCES.map(([file]) => file),
): string[] {
  const measured = [...lcov.matchAll(/^SF:(.+)$/gmu)].map((match) => normalize(match[1] ?? ""));
  return files
    .filter(isProductSource)
    .filter((file) => !exempt.includes(file))
    .filter((file) => !measured.some((entry) => entry === file || entry.endsWith(`/${file}`)));
}

/** The lcov files that together measure product source: the one Vitest run's. */
export const LCOV_FILES = [["coverage", "vitest", "lcov.info"]] as const;

/** CLI body: reads every lcov file under `root` and sets the exit code. */
export async function runCoverageScope(root: string, files: readonly string[]): Promise<void> {
  const reports = await Promise.all(
    LCOV_FILES.map((parts) =>
      readFile(join(root, ...parts), "utf8").catch(() => {
        throw new Error(`${parts.join("/")} is missing; run \`bun run test:vitest\` first`);
      }),
    ),
  );
  const lcov = reports.join("\n");
  const missing = unmeasuredProductSources(lcov, files);
  if (missing.length) {
    console.error(
      `Product source files that no test loads (not covered by the per-file gate):\n${missing.join("\n")}`,
    );
    process.exitCode = 1;
  } else console.log("Coverage scope ok: every product source file is measured or exempt");
}

/** Tracked and new non-ignored files under `root`, so unstaged new sources are checked too. */
export function trackedFiles(root: string): string[] {
  return execFileSync(
    "git",
    ["-C", root, "ls-files", "--cached", "--others", "--exclude-standard", "-z"],
    {
      encoding: "utf8",
      env: cleanGitEnv(),
    },
  )
    .split("\0")
    .filter(Boolean);
}

/** Process entry: checks the repository containing this script (or the given root and file list). */
export async function coverageScopeMain(
  root: string = resolve(fileURLToPath(new URL("../..", import.meta.url))),
  files: readonly string[] = trackedFiles(root),
): Promise<void> {
  await runCoverageScope(root, files);
}

if (import.meta.main) await coverageScopeMain();
