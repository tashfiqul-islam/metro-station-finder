import { readFileSync } from "node:fs";

import { isRecord } from "../lib/guards";

const text = readFileSync(".github/workflows/quality.yml", "utf8");

function record(value: unknown, what: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${what} is not an object`);
  return value;
}

function job(name: string): Record<string, unknown> {
  const doc = record(Bun.YAML.parse(text), "workflow");
  return record(record(doc["jobs"], "jobs")[name], `jobs.${name}`);
}

function stepsOf(entry: Record<string, unknown>): Record<string, unknown>[] {
  const steps = entry["steps"];
  if (!Array.isArray(steps)) throw new Error("steps is not a list");
  return (steps as unknown[]).map((step, i) => record(step, `step ${i}`));
}

const PRODUCT_GUARD = "${{ needs.changes.outputs.product == 'true' }}";

test("planning#328 the changes job outputs only product and runs only the repo script", () => {
  const changes = job("changes");
  expect(changes["outputs"]).toEqual({ product: "${{ steps.docs.outputs.product }}" });
  expect(changes["if"]).toBeUndefined();
  const steps = stepsOf(changes);
  const run = steps.filter((step) => step["run"] !== undefined).map((step) => step["run"]);
  expect(run).toEqual(["node scripts/ci/changed-files.ts"]);
  // planning#260: an integration push is classified from the last green push run (looked up with the job token) to
  // `after`, never from `before`, so the script needs the ref, the head, the token and the repository.
  const classify = steps.find((step) => step["run"] === "node scripts/ci/changed-files.ts");
  expect(classify?.["env"]).toEqual({
    EVENT_NAME: "${{ github.event_name }}",
    REF: "${{ github.ref }}",
    BASE_SHA: "${{ github.event.pull_request.base.sha }}",
    HEAD_SHA: "${{ github.event.pull_request.head.sha || github.event.after }}",
    GH_TOKEN: "${{ github.token }}",
    REPOSITORY: "${{ github.repository }}",
  });
  // Least privilege: read the repository and the Actions runs, nothing else.
  expect(changes["permissions"]).toEqual({ contents: "read", actions: "read" });
  // The push range needs the full history; a shallow clone would make git fail and run everything.
  const checkout = steps.find((step) => String(step["uses"]).startsWith("actions/checkout@"));
  expect(record(checkout?.["with"], "with")["fetch-depth"]).toBe(0);
});

test("planning#328 build and smoke wait for changes and run only when product is exactly true", () => {
  for (const name of ["build", "smoke"]) {
    expect(job(name)["needs"], name).toEqual(["changes"]);
    expect(job(name)["if"], name).toBe(PRODUCT_GUARD);
  }
});

test("planning#222 15 browser jobs: Chromium 3, Firefox 4, WebKit 5, mobile 3, each project's shards 1/N to N/N", () => {
  expect(record(job("build")["strategy"], "strategy")["matrix"]).toEqual({
    shard: ["1/3", "2/3", "3/3"],
  });
  const matrix = record(record(job("smoke")["strategy"], "strategy")["matrix"], "matrix");
  const listed = matrix["include"];
  if (!Array.isArray(listed)) throw new Error("matrix.include is not a list");
  const include = listed.map((entry: unknown) => record(entry, "entry"));
  const shards = new Map<string, string[]>();
  for (const { project, shard } of include)
    shards.set(String(project), [...(shards.get(String(project)) ?? []), String(shard)]);
  expect(Object.fromEntries(shards)).toEqual({
    firefox: ["1/4", "2/4", "3/4", "4/4"],
    webkit: ["1/5", "2/5", "3/5", "4/5", "5/5"],
    "mobile-chrome": ["1/3", "2/3", "3/3"],
  });
});

test("METRO-62 build, smoke and preview stay fail-closed: no always() or !cancelled() in their conditions", () => {
  for (const name of ["build", "smoke", "preview"]) {
    const condition = String(job(name)["if"]);
    expect(condition).not.toMatch(/always\(\)|cancelled\(\)|failure\(\)|success\(\)/u);
  }
});

test("planning#328 the preview waits for changes and runs only on a product change", () => {
  const preview = job("preview");
  expect(preview["needs"]).toEqual(["changes", "checks", "build"]);
  expect(String(preview["if"])).toContain("needs.changes.outputs.product == 'true'");
  expect(String(preview["if"])).toContain("github.event_name == 'pull_request'");
});

test("METRO-62 Quality gates always runs, needs all four jobs and keeps its name", () => {
  const quality = job("quality");
  expect(quality["name"]).toBe("Quality gates");
  expect(quality["if"]).toBe("${{ always() }}");
  expect(quality["needs"]).toEqual(["changes", "checks", "build", "smoke"]);
  const steps = stepsOf(quality);
  const verify = steps.find((step) => step["run"] === "node scripts/ci/ci-results.ts");
  expect(record(verify?.["env"], "env")["REQUIRED_JOB_RESULTS"]).toBe("${{ toJSON(needs) }}");
  // planning#203: the aggregate allows a skipped `smoke` on a pull request only, so it needs the event.
  expect(record(verify?.["env"], "env")["EVENT_NAME"]).toBe("${{ github.event_name }}");
  // ...and a manual run counts only on an integration ref, so it needs the ref too.
  expect(record(verify?.["env"], "env")["REF"]).toBe("${{ github.ref }}");
});

test("planning#328 checks always runs the full check and uploads coverage, with no change-based condition", () => {
  const entry = job("checks");
  // No job `if`: a failed `changes` skips it and the gate fails.
  expect(entry["if"]).toBeUndefined();
  expect(entry["needs"]).toEqual(["changes"]);
  const steps = stepsOf(entry);
  expect(steps.find((step) => step["run"] === "bun run check:timed")?.["if"]).toBeUndefined();
  const upload = steps.find((step) => String(step["uses"]).startsWith("actions/upload-artifact@"));
  expect(upload?.["if"]).toBeUndefined();
  expect(steps.filter((step) => String(step["if"]).includes("needs.changes"))).toEqual([]);
});

test("planning#222 checks runs both scans on a full-history checkout, unconditionally, after the checks", () => {
  const steps = stepsOf(job("checks"));
  const runs = steps.map((step) => step["run"]);
  const checks = runs.indexOf("bun run check:timed");
  expect(checks).toBeGreaterThan(-1);
  expect(runs.indexOf("bun run scan")).toBeGreaterThan(checks);
  expect(runs.indexOf("bun run scan:history")).toBeGreaterThan(checks);
  for (const run of ["bun run scan", "bun run scan:history"]) {
    const step = steps.find((entry) => entry["run"] === run);
    expect(step?.["if"], run).toBeUndefined();
    expect(step?.["continue-on-error"], run).toBeUndefined();
  }
  const checkout = steps.find((step) => String(step["uses"]).startsWith("actions/checkout@"));
  expect(record(checkout?.["with"], "with")["fetch-depth"]).toBe(0);
  // No separate job: the scans are part of `checks`, which `Quality gates` requires.
  expect(() => job("security")).toThrow("jobs.security is not an object");
});

test("METRO-62 the docs-only decision is not made by a workflow-level path filter", () => {
  const on = record(record(Bun.YAML.parse(text), "workflow")["on"], "on");
  // `workflow_dispatch:` (planning#203) has no settings, so its value is null.
  for (const trigger of Object.values(on).filter((value) => value !== null))
    for (const key of ["paths", "paths-ignore"])
      expect(record(trigger, "trigger")[key]).toBeUndefined();
});
