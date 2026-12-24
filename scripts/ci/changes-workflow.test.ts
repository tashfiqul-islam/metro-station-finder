import { record, workflow, workflowJob } from "../lib/test-support";

const QUALITY = "quality.yml";
const job = (id: string) => workflowJob(QUALITY, id);

test("the changes job outputs only product and runs only the repo script", () => {
  const { job: changes, steps } = job("changes");
  expect(changes["outputs"]).toEqual({ product: "${{ steps.docs.outputs.product }}" });
  expect(changes["if"]).toBeUndefined();
  const run = steps.filter((step) => step["run"] !== undefined).map((step) => step["run"]);
  expect(run).toEqual(["node scripts/ci/changed-files.ts"]);
  // A push is classified from the last green push run, so the script needs the ref, the head, the token and the repository.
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

test("build, smoke and preview run only on a product change and stay fail-closed", () => {
  for (const name of ["build", "smoke"]) {
    expect(job(name).job["needs"], name).toEqual(["changes"]);
    expect(job(name).job["if"], name).toBe("${{ needs.changes.outputs.product == 'true' }}");
  }
  const { job: preview } = job("preview");
  expect(preview["needs"]).toEqual(["changes", "checks", "build"]);
  expect(String(preview["if"])).toContain("needs.changes.outputs.product == 'true'");
  expect(String(preview["if"])).toContain("github.event_name == 'pull_request'");
  expect(String(preview["if"])).not.toMatch(/always\(\)|cancelled\(\)|failure\(\)|success\(\)/u);
});

test("15 browser jobs: Chromium 3, Firefox 4, WebKit 5, mobile 3, each project's shards 1/N to N/N", () => {
  expect(record(job("build").job["strategy"], "strategy")["matrix"]).toEqual({
    shard: ["1/3", "2/3", "3/3"],
  });
  const matrix = record(record(job("smoke").job["strategy"], "strategy")["matrix"], "matrix");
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

test("Quality gates always runs, needs all four jobs and keeps its name", () => {
  const { job: quality, steps } = job("quality");
  expect(quality["name"]).toBe("Quality gates");
  expect(quality["if"]).toBe("${{ always() }}");
  expect(quality["needs"]).toEqual(["changes", "checks", "build", "smoke"]);
  const verify = steps.find((step) => step["run"] === "node scripts/ci/ci-results.ts");
  expect(record(verify?.["env"], "env")["REQUIRED_JOB_RESULTS"]).toBe("${{ toJSON(needs) }}");
  // The aggregate allows a skipped `smoke` on a pull request or main push only, so it needs the event and the ref.
  expect(record(verify?.["env"], "env")["EVENT_NAME"]).toBe("${{ github.event_name }}");
  expect(record(verify?.["env"], "env")["REF"]).toBe("${{ github.ref }}");
});

test("checks always runs the full check, uploads coverage and runs both scans after it, unconditionally", () => {
  const { job: entry, steps } = job("checks");
  // No job `if`: a failed `changes` skips it and the gate fails.
  expect(entry["if"]).toBeUndefined();
  expect(entry["needs"]).toEqual(["changes"]);
  const runs = steps.map((step) => step["run"]);
  const checks = runs.indexOf("bun run check");
  expect(checks).toBeGreaterThan(-1);
  expect(runs.indexOf("bun run scan")).toBeGreaterThan(checks);
  expect(runs.indexOf("bun run scan:history")).toBeGreaterThan(checks);
  const upload = steps.find((step) => String(step["uses"]).startsWith("actions/upload-artifact@"));
  for (const step of [...steps.filter((s) => String(s["run"]).startsWith("bun run ")), upload]) {
    expect(step?.["if"], String(step?.["run"])).toBeUndefined();
    expect(step?.["continue-on-error"], String(step?.["run"])).toBeUndefined();
  }
  const checkout = steps.find((step) => String(step["uses"]).startsWith("actions/checkout@"));
  expect(record(checkout?.["with"], "with")["fetch-depth"]).toBe(0);
  // No separate job: the scans are part of `checks`, which `Quality gates` requires.
  expect(() => job("security")).toThrow("jobs.security is not an object");
});

test("the docs-only decision is not made by a workflow-level path filter", () => {
  const on = record(workflow(QUALITY)["on"], "on");
  // `workflow_dispatch:` has no settings, so its value is null.
  for (const trigger of Object.values(on).filter((value) => value !== null))
    for (const key of ["paths", "paths-ignore"])
      expect(record(trigger, "trigger")[key]).toBeUndefined();
});
