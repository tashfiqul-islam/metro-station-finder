import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { isRecord } from "../lib/guards.ts";
import { FILTERED_PUSH_REF } from "./changed-files.ts";

// planning#222: the `security` scans run inside `checks`.
const REQUIRED_JOBS = ["changes", "checks", "build", "smoke"] as const;
/**
 * planning#203: a manual run (`workflow_dispatch`) is only valid on the integration ref. On any other ref it would put a
 * green `Quality gates` on a branch commit without the pull request checks (commit messages, the Chromium-only tier).
 * planning#282: `main` is the only integration branch since the default-branch switch.
 */
const DISPATCH_REFS = new Set(["refs/heads/main"]);
export const DISPATCH_REF_MESSAGE = "A manual Quality run is allowed only on main";

function dispatchAllowed(event: string | undefined, ref: string | undefined): boolean {
  return event !== "workflow_dispatch" || (ref !== undefined && DISPATCH_REFS.has(ref));
}

function resultOf(entry: unknown): unknown {
  return isRecord(entry) ? entry["result"] : undefined;
}

function succeeded(entry: unknown): boolean {
  return resultOf(entry) === "success";
}

/** True only when the `changes` job succeeded and reported `output` as exactly "true". */
function reportedTrue(changes: unknown, output: "docs_only" | "editor_only"): boolean {
  if (!succeeded(changes) || !isRecord(changes)) return false;
  const outputs = changes["outputs"];
  return isRecord(outputs) && outputs[output] === "true";
}

/** True only when the `changes` job succeeded and reported exactly `web=false` (planning#212). */
function webUnchanged(changes: unknown): boolean {
  if (!succeeded(changes) || !isRecord(changes)) return false;
  const outputs = changes["outputs"];
  return isRecord(outputs) && outputs["web"] === "false";
}

/**
 * Every job in `needs` must succeed, and the known required jobs must be present.
 * Checking all entries means a job added to the workflow `needs` list cannot fail silently;
 * the required list is a floor that stops a gate being dropped from `needs`.
 *
 * Exceptions: (METRO-62) `build` may be skipped when `changes` succeeded and reported `docs_only` (or, planning#318,
 * `editor_only`) as exactly "true";
 * (planning#203, planning#212) `smoke` may be skipped when `event` is exactly "pull_request" (or, planning#260,
 * "push" to `FILTERED_PUSH_REF`) and `changes` succeeded and reported `web` as exactly "false", so a change that
 * touches the web app can never skip the browser matrix.
 * Any other skip is a failure, so a mis-wired condition cannot pass. A `workflow_dispatch` on a ref outside
 * `DISPATCH_REFS` fails whatever the jobs did.
 */
export function requiredJobsSucceeded(needs: unknown, event?: string, ref?: string): boolean {
  if (!isRecord(needs) || !dispatchAllowed(event, ref)) return false;
  if (!REQUIRED_JOBS.every((job) => job in needs)) return false;
  return Object.entries(needs).every(
    ([job, entry]) =>
      succeeded(entry) ||
      // planning#318: an editor-only change skips the build too.
      (job === "build" &&
        resultOf(entry) === "skipped" &&
        (reportedTrue(needs["changes"], "docs_only") ||
          reportedTrue(needs["changes"], "editor_only"))) ||
      // planning#203: only a pull request skips the non-Chromium matrix; on dispatch it must succeed.
      // planning#212: and only when `changes` said the web app was untouched (web is exactly "false").
      // planning#260, planning#282: a push to the integration branch `main` is filtered the same way.
      (job === "smoke" &&
        resultOf(entry) === "skipped" &&
        (event === "pull_request" || (event === "push" && ref === FILTERED_PUSH_REF)) &&
        webUnchanged(needs["changes"])),
  );
}

/** CLI body: fails unless every required quality job succeeded. */
export function runCiResults(env: NodeJS.ProcessEnv): void {
  if (!dispatchAllowed(env["EVENT_NAME"], env["REF"])) throw new Error(DISPATCH_REF_MESSAGE);
  const needs: unknown = JSON.parse(env["REQUIRED_JOB_RESULTS"] ?? "null");
  if (!requiredJobsSucceeded(needs, env["EVENT_NAME"], env["REF"]))
    throw new Error("Required quality jobs did not all succeed");
  console.log("All required quality jobs succeeded");
}

const isEntry = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntry) runCiResults(process.env);
