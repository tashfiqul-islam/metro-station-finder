import { readFileSync } from "node:fs";

import { isRecord } from "../lib/guards";
import { toParsedWorkflow, uncredentialedMiseCacheViolations } from "./workflow-policy";

const text = readFileSync(".github/workflows/reviewer-record.yml", "utf8");

/** The one mise version: mise.toml min_version (Renovate moves it with every workflow input). */
const miseVersion = /^min_version = "([^"]+)"/mu.exec(readFileSync("mise.toml", "utf8"))?.[1] ?? "";

function record(value: unknown, what: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${what} is not an object`);
  return value;
}

function parsedJob(id: string) {
  const doc = record(Bun.YAML.parse(text), "workflow");
  const jobs = record(doc["jobs"], "jobs");
  const job = record(jobs[id], `jobs.${id}`);
  const steps = job["steps"];
  if (!Array.isArray(steps)) throw new Error("steps is not a list");
  return { doc, jobs, job, steps: (steps as unknown[]).map((s, i) => record(s, `step ${i}`)) };
}

/** The evaluate job: the one that checks out code and runs third-party actions. */
const parsed = () => parsedJob("evaluate");

test("planning#211 the workflow is named Reviewer record and has the start, evaluate and finish jobs", () => {
  const { doc, jobs, job } = parsed();
  expect(doc["name"]).toBe("Reviewer record");
  expect(Object.keys(jobs)).toEqual(["start", "evaluate", "finish"]);
  // No job is named like the required check, or its own result would compete with the check run; a skipped or
  // neutral job would count as success, so evaluate has no `if` either.
  expect(Object.values(jobs).map((entry) => record(entry, "job")["name"])).toEqual([
    "Start the Reviewer record",
    "Evaluate the Reviewer record",
    "Finish the Reviewer record",
  ]);
  expect(job["if"]).toBeUndefined();
});

test("METRO-36 it runs only on pull_request, including body edits", () => {
  const { doc } = parsed();
  const on = record(doc["on"], "on");
  expect(Object.keys(on)).toEqual(["pull_request"]);
  const pr = record(on["pull_request"], "on.pull_request");
  expect(pr["types"]).toEqual(["opened", "edited", "synchronize", "reopened"]);
  expect(pr["branches"]).toEqual(["feature/metro-rebuild", "main"]);
  for (const forbidden of ["pull_request_target", "workflow_run", "workflow_dispatch", "push:"])
    expect(text).not.toContain(forbidden);
});

test("METRO-36 it has its own per-pull-request concurrency group, not the Quality one", () => {
  const { doc } = parsed();
  expect(doc["concurrency"]).toEqual({
    group: "reviewer-record-${{ github.event.pull_request.number }}",
    "cancel-in-progress": "${{ github.event_name == 'pull_request' }}",
  });
});

test("planning#211 permissions are empty at the top; only start and finish write, and only check runs", () => {
  const { doc, jobs } = parsed();
  expect(doc["permissions"]).toEqual({});
  expect(record(jobs["start"], "start")["permissions"]).toEqual({ checks: "write" });
  expect(record(jobs["evaluate"], "evaluate")["permissions"]).toEqual({
    contents: "read",
    "pull-requests": "read",
  });
  expect(record(jobs["finish"], "finish")["permissions"]).toEqual({ checks: "write" });
});

test("planning#211 github.token reaches the three jobs only as GH_TOKEN in one step each", () => {
  const holders = ["start", "evaluate", "finish"].map((id) => {
    const found = parsedJob(id).steps.filter((step) =>
      JSON.stringify(step).includes("github.token"),
    );
    expect(found).toHaveLength(1);
    expect(record(found[0]?.["env"], "env")["GH_TOKEN"]).toBe("${{ github.token }}");
    return found[0]?.["run"];
  });
  expect(holders[1]).toBe("node scripts/ci/reviewer-record.ts");
  expect(text.match(/github\.token/gu)).toHaveLength(3);
});

test("planning#211 start has one gh api step that creates the check run in_progress and outputs its id", () => {
  const { job, steps } = parsedJob("start");
  expect(steps).toHaveLength(1);
  const [step = {}] = steps;
  expect(step["id"]).toBe("create");
  expect(step["uses"]).toBeUndefined();
  const run = String(step["run"]);
  expect(run).toContain('gh api --method POST "repos/$REPOSITORY/check-runs"');
  expect(run).toContain('-f name="Reviewer record"');
  expect(run).toContain("-f status=in_progress");
  expect(run).not.toMatch(/conclusion|skipped|neutral/u);
  expect(record(step["env"], "env")).toEqual({
    GH_TOKEN: "${{ github.token }}",
    REPOSITORY: "${{ github.repository }}",
    HEAD_SHA: "${{ github.event.pull_request.head.sha }}",
  });
  expect(job["outputs"]).toEqual({ id: "${{ steps.create.outputs.id }}" });
  expect(job["if"]).toBeUndefined();
  expect(job["needs"]).toBeUndefined();
  expect(step["if"]).toBeUndefined();
  expect(step["continue-on-error"]).toBeUndefined();
});

test("planning#211 evaluate outputs the decision and the summary from the evaluator step", () => {
  const { job, steps } = parsed();
  expect(job["outputs"]).toEqual({
    decision: "${{ steps.check.outputs.decision }}",
    summary: "${{ steps.check.outputs.summary }}",
  });
  const check = steps.find((step) => step["run"] === "node scripts/ci/reviewer-record.ts");
  expect(check?.["id"]).toBe("check");
  expect(record(check?.["env"], "env")["CHECK_RUN_ID"]).toBeUndefined();
});

/** Runs finish's script with `gh` stubbed as a shell function; returns the arguments it was called with. */
function runFinish(decision: string, result: string): string {
  const script = String(parsedJob("finish").steps[0]?.["run"]);
  const run = Bun.spawnSync(["sh", "-c", `gh() { echo "$@"; }\n${script}`], {
    env: {
      ...process.env,
      REPOSITORY: "o/r",
      CHECK_RUN_ID: "9",
      EVALUATE_RESULT: result,
      DECISION: decision,
      SUMMARY: "fixed reason",
    },
  });
  expect(run.exitCode).toBe(0);
  return run.stdout.toString().trim();
}

test("planning#211 finish has one gh api step that always runs once start made a check run", () => {
  const { job, steps } = parsedJob("finish");
  expect(steps).toHaveLength(1);
  expect(steps[0]?.["uses"]).toBeUndefined();
  expect(String(steps[0]?.["run"])).toContain(
    'gh api --method PATCH "repos/$REPOSITORY/check-runs/$CHECK_RUN_ID"',
  );
  expect(job["needs"]).toEqual(["start", "evaluate"]);
  expect(job["if"]).toBe("${{ always() && needs.start.result == 'success' }}");
  expect(record(steps[0]?.["env"], "env")).toEqual({
    GH_TOKEN: "${{ github.token }}",
    REPOSITORY: "${{ github.repository }}",
    CHECK_RUN_ID: "${{ needs.start.outputs.id }}",
    EVALUATE_RESULT: "${{ needs.evaluate.result }}",
    DECISION: "${{ needs.evaluate.outputs.decision }}",
    SUMMARY: "${{ needs.evaluate.outputs.summary }}",
  });
});

test("planning#211 finish completes the check run from the decision", () => {
  expect(runFinish("pass", "success")).toContain("conclusion=success");
  expect(runFinish("pass", "success")).toContain("output[summary]=fixed reason");
  expect(runFinish("fail", "failure")).toContain("conclusion=failure");
  expect(runFinish("fail", "failure")).toContain("output[summary]=fixed reason");
  expect(runFinish("pending", "success")).toBe("");
  // A broken, cancelled or silent evaluator never leaves the run in progress and never passes.
  for (const [decision, result] of [
    ["", "failure"],
    ["", "cancelled"],
    ["", "success"],
    ["pending", "failure"],
    ["pass", "failure"],
    ["pass", "cancelled"],
  ] as const) {
    const out = runFinish(decision, result);
    expect(out).toContain("conclusion=failure");
    expect(out).toContain("output[summary]=The evaluator did not finish; read the Evaluate job.");
  }
});

test("METRO-36 no secrets, no actions/cache step, no persisted credentials, no write access", () => {
  const { steps } = parsed();
  const [checkout = {}, tools = {}] = steps;
  expect(String(checkout["uses"])).toStartWith("actions/checkout@");
  expect(record(checkout["with"], "checkout.with")["persist-credentials"]).toBe(false);
  expect(record(checkout["with"], "checkout.with")["fetch-depth"]).toBe(0);
  expect(String(tools["uses"])).toStartWith("jdx/mise-action@");
  // METRO-97: the evaluate job holds no Cloudflare credential or secret and no write permission (`checks: write`
  // lives only in start and finish), so mise-action's own cache stays on and a warm run downloads nothing.
  expect(record(tools["with"], "tools.with")["cache"]).toBeUndefined();
  expect(text.replaceAll("checks: write", "")).not.toMatch(
    /secrets\.|actions\/cache|write|GITHUB_TOKEN/u,
  );
});

test("METRO-36 every step is named and every action is pinned to a commit", () => {
  const { steps } = parsed();
  for (const step of steps) {
    expect(typeof step["name"] === "string" && step["name"] !== "").toBe(true);
  }
  const actions = steps.flatMap((step) => (typeof step["uses"] === "string" ? [step["uses"]] : []));
  expect(actions.length).toBeGreaterThan(0);
  for (const action of actions) expect(action).toMatch(/@[0-9a-f]{40} *$/u);
  expect(miseVersion).toMatch(/^\d{4}\.\d+\.\d+$/u);
  expect(text).toContain(`version: ${miseVersion}\n`);
});

test("METRO-36 the untrusted body reaches the script only through an environment variable", () => {
  const { steps } = parsed();
  const check = steps.find((step) => step["run"] === "node scripts/ci/reviewer-record.ts");
  expect(check).toBeDefined();
  expect(check?.["env"]).toEqual({
    PR_BODY: "${{ github.event.pull_request.body }}",
    BASE_SHA: "${{ github.event.pull_request.base.sha }}",
    HEAD_SHA: "${{ github.event.pull_request.head.sha }}",
    PR_NUMBER: "${{ github.event.pull_request.number }}",
    REPOSITORY: "${{ github.repository }}",
    GH_TOKEN: "${{ github.token }}",
  });
  const runs = steps.flatMap((step) => (typeof step["run"] === "string" ? [step["run"]] : []));
  expect(runs.length).toBeGreaterThan(0);
  for (const run of runs) expect(run).not.toContain("${{");
  expect(text.match(/pull_request\.body/gu)).toHaveLength(2);
});

test("METRO-36 an oversized body fails with a clear message before the body is passed on", () => {
  const { steps } = parsed();
  const index = steps.findIndex(
    (step) => step["name"] === "Reject a body too large to pass safely",
  );
  const check = steps.findIndex((step) => step["run"] === "node scripts/ci/reviewer-record.ts");
  expect(index).toBeGreaterThan(-1);
  expect(index).toBeLessThan(check);
  const guard = steps[index] ?? {};
  expect(guard["env"]).toBeUndefined();
  expect(String(guard["run"])).toContain("$GITHUB_EVENT_PATH");
  expect(String(guard["run"])).toContain("32768");
  expect(String(guard["run"])).toContain("exit 1");
});

test("METRO-201 the data source check is a step before the reviewer check and takes no body or token", () => {
  const { steps } = parsed();
  const source = steps.findIndex((step) => step["run"] === "node scripts/ci/data-source.ts");
  const guard = steps.findIndex(
    (step) => step["name"] === "Reject a body too large to pass safely",
  );
  const check = steps.findIndex((step) => step["run"] === "node scripts/ci/reviewer-record.ts");
  expect(source).toBeGreaterThan(guard);
  expect(source).toBeLessThan(check);
  expect(steps[source]?.["env"]).toBeUndefined();
  expect(steps[source]?.["if"]).toBeUndefined();
});

test("METRO-36 the Quality workflow no longer carries the reviewer job or the edited trigger", () => {
  const quality = readFileSync(".github/workflows/quality.yml", "utf8");
  expect(quality).not.toMatch(/reviewer|\breview:|\bedited\b/iu);
  const needs = quality.match(/needs: \[changes, checks, build, smoke, security\]\n {4}runs-on/u);
  expect(needs).not.toBeNull();
  expect(readFileSync("scripts/ci/ci-results.ts", "utf8")).not.toContain('"review"');
});

function realWorkflow() {
  return toParsedWorkflow("reviewer-record.yml", Bun.YAML.parse(text));
}

function toolsStep(workflow: ReturnType<typeof realWorkflow>): Record<string, unknown> {
  const steps = workflow.jobs["evaluate"]?.["steps"];
  if (!Array.isArray(steps)) throw new Error("steps is not a list");
  return record(steps[1], "tools step");
}

test('METRO-97 the real workflow keeps mise-action\'s cache on and the rule flags cache: false or "false"', () => {
  expect(uncredentialedMiseCacheViolations([realWorkflow()])).toEqual([]);
  for (const value of [false, "false"]) {
    const copy = realWorkflow();
    const step = toolsStep(copy);
    step["with"] = { ...record(step["with"], "tools.with"), cache: value };
    expect(uncredentialedMiseCacheViolations([copy])).toEqual([
      "reviewer-record.yml job evaluate step Install pinned tools with mise: mise-action disables its cache",
    ]);
  }
  const explicit = realWorkflow();
  const step = toolsStep(explicit);
  step["with"] = { ...record(step["with"], "tools.with"), cache: true };
  expect(uncredentialedMiseCacheViolations([explicit])).toEqual([]);
});
