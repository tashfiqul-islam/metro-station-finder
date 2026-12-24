import { isRecord } from "../lib/guards.ts";
import { FILTERED_PUSH_REF } from "./changed-files.ts";

const REQUIRED_JOBS = ["changes", "checks", "build", "smoke"] as const;
/** On any ref but `main`, a manual run would put a green `Quality gates` on a commit without the pull request checks. */
export const DISPATCH_REF_MESSAGE = "A manual Quality run is allowed only on main";

const dispatchAllowed = (event: string | undefined, ref: string | undefined) =>
  event !== "workflow_dispatch" || ref === "refs/heads/main";

const resultOf = (entry: unknown): unknown => (isRecord(entry) ? entry["result"] : undefined);

/** True only when the `changes` job succeeded and reported exactly `product=false`. */
function productUnchanged(changes: unknown): boolean {
  const outputs = isRecord(changes) ? changes["outputs"] : undefined;
  return resultOf(changes) === "success" && isRecord(outputs) && outputs["product"] === "false";
}

/**
 * Every job in `needs` must succeed, and the required jobs must be present. Only `build` and `smoke` may be skipped, and
 * only on a pull request or a push to `main` that `changes` found to be non-product.
 */
export function requiredJobsSucceeded(needs: unknown, event?: string, ref?: string): boolean {
  if (!isRecord(needs) || !dispatchAllowed(event, ref)) return false;
  if (!REQUIRED_JOBS.every((job) => job in needs)) return false;
  const filtered = event === "pull_request" || (event === "push" && ref === FILTERED_PUSH_REF);
  return Object.entries(needs).every(
    ([job, entry]) =>
      resultOf(entry) === "success" ||
      ((job === "build" || job === "smoke") &&
        resultOf(entry) === "skipped" &&
        filtered &&
        productUnchanged(needs["changes"])),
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

if (import.meta.main) runCiResults(process.env);
