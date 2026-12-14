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

function parsed() {
  const doc = record(Bun.YAML.parse(text), "workflow");
  const jobs = record(doc["jobs"], "jobs");
  const job = record(jobs["review"], "jobs.review");
  const steps = job["steps"];
  if (!Array.isArray(steps)) throw new Error("steps is not a list");
  return { doc, jobs, job, steps: (steps as unknown[]).map((s, i) => record(s, `step ${i}`)) };
}

test("METRO-36 the workflow is named Reviewer record and has the single evaluating job", () => {
  const { doc, jobs, job } = parsed();
  expect(doc["name"]).toBe("Reviewer record");
  expect(Object.keys(jobs)).toEqual(["review"]);
  // planning#211: the job must not be named like the required check, or its own result would compete with
  // the check run it creates; a skipped or neutral job would count as success, so no `if` either.
  expect(job["name"]).toBe("Evaluate the Reviewer record");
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

test("planning#211 permissions are empty at the top; the job reads, and writes only check runs", () => {
  const { doc, job } = parsed();
  expect(doc["permissions"]).toEqual({});
  expect(job["permissions"]).toEqual({
    contents: "read",
    "pull-requests": "read",
    checks: "write",
  });
});

test("planning#211 github.token reaches only the pending step and the check step, as GH_TOKEN", () => {
  const { steps } = parsed();
  const holders = steps.filter((step) => JSON.stringify(step).includes("github.token"));
  expect(holders.map((step) => step["name"])).toEqual([
    "Mark the Reviewer record pending",
    "Require a recorded independent reviewer",
  ]);
  for (const holder of holders)
    expect(record(holder["env"], "env")["GH_TOKEN"]).toBe("${{ github.token }}");
  expect(text.match(/github\.token/gu)).toHaveLength(2);
});

test("planning#211 the first step creates the Reviewer record check run in_progress and passes its id on", () => {
  const { steps } = parsed();
  const [first = {}] = steps;
  expect(first["name"]).toBe("Mark the Reviewer record pending");
  expect(first["id"]).toBe("pending");
  expect(first["uses"]).toBeUndefined();
  const run = String(first["run"]);
  expect(run).toContain('gh api --method POST "repos/$REPOSITORY/check-runs"');
  expect(run).toContain('-f name="Reviewer record"');
  expect(run).toContain("-f status=in_progress");
  expect(run).not.toMatch(/conclusion|skipped|neutral/u);
  expect(record(first["env"], "env")).toEqual({
    GH_TOKEN: "${{ github.token }}",
    REPOSITORY: "${{ github.repository }}",
    HEAD_SHA: "${{ github.event.pull_request.head.sha }}",
  });
  expect(first["if"]).toBeUndefined();
  expect(first["continue-on-error"]).toBeUndefined();
  const check = steps.find((step) => step["run"] === "node scripts/ci/reviewer-record.ts");
  expect(record(check?.["env"], "env")["CHECK_RUN_ID"]).toBe("${{ steps.pending.outputs.id }}");
});

test("METRO-36 no secrets, no actions/cache step, no persisted credentials, no write access", () => {
  const { steps } = parsed();
  const [, checkout = {}, tools = {}] = steps;
  expect(String(checkout["uses"])).toStartWith("actions/checkout@");
  expect(record(checkout["with"], "checkout.with")["persist-credentials"]).toBe(false);
  expect(record(checkout["with"], "checkout.with")["fetch-depth"]).toBe(0);
  expect(String(tools["uses"])).toStartWith("jdx/mise-action@");
  // METRO-97: the job holds no credential, so mise-action's own cache stays on and a warm run downloads nothing.
  expect(record(tools["with"], "tools.with")["cache"]).toBeUndefined();
  // planning#211: the one write is `checks: write` on the job, to create and complete the check run.
  expect(text.replace("checks: write", "")).not.toMatch(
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
    CHECK_RUN_ID: "${{ steps.pending.outputs.id }}",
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
  const steps = workflow.jobs["review"]?.["steps"];
  if (!Array.isArray(steps)) throw new Error("steps is not a list");
  return record(steps[2], "tools step");
}

test('METRO-97 the real workflow keeps mise-action\'s cache on and the rule flags cache: false or "false"', () => {
  expect(uncredentialedMiseCacheViolations([realWorkflow()])).toEqual([]);
  for (const value of [false, "false"]) {
    const copy = realWorkflow();
    const step = toolsStep(copy);
    step["with"] = { ...record(step["with"], "tools.with"), cache: value };
    expect(uncredentialedMiseCacheViolations([copy])).toEqual([
      "reviewer-record.yml job review step Install pinned tools with mise: mise-action disables its cache",
    ]);
  }
  const explicit = realWorkflow();
  const step = toolsStep(explicit);
  step["with"] = { ...record(step["with"], "tools.with"), cache: true };
  expect(uncredentialedMiseCacheViolations([explicit])).toEqual([]);
});
