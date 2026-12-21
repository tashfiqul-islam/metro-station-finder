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

const SKIP_GUARD =
  "${{ needs.changes.outputs.docs_only != 'true' && needs.changes.outputs.editor_only != 'true' }}";

test("METRO-62 the changes job outputs docs_only, web and editor_only and runs only the repo script", () => {
  const changes = job("changes");
  // planning#212: and `web`, which decides whether a pull request runs the Firefox, WebKit and mobile matrices.
  expect(changes["outputs"]).toEqual({
    docs_only: "${{ steps.docs.outputs.docs_only }}",
    web: "${{ steps.docs.outputs.web }}",
    // planning#318: whether only editor settings changed (build, full check and preview skipped).
    editor_only: "${{ steps.docs.outputs.editor_only }}",
  });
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

test("METRO-62 build waits for changes and is skipped unless docs_only or editor_only is exactly true", () => {
  const build = job("build");
  expect(build["needs"]).toEqual(["changes"]);
  expect(build["if"]).toBe(SKIP_GUARD);
});

test("METRO-62 build, smoke and preview stay fail-closed: no always() or !cancelled() in their conditions", () => {
  for (const name of ["build", "smoke", "preview"]) {
    const condition = String(job(name)["if"]);
    expect(condition).not.toMatch(/always\(\)|cancelled\(\)|failure\(\)|success\(\)/u);
  }
});

test("METRO-62 the preview waits for changes and is skipped on docs-only changes", () => {
  const preview = job("preview");
  // planning#203: not `smoke`, which pull requests skip (a skipped need would skip the preview).
  expect(preview["needs"]).toEqual(["changes", "checks", "build"]);
  expect(String(preview["if"])).toContain("needs.changes.outputs.docs_only != 'true'");
  expect(String(preview["if"])).toContain("needs.changes.outputs.editor_only != 'true'");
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

test("planning#318 checks always runs; only an exactly editor-only change swaps the full check for check:fast", () => {
  const entry = job("checks");
  // No job `if`: docs-only changes still run the full check. A failed `changes` skips it and the gate fails.
  expect(entry["if"]).toBeUndefined();
  expect(entry["needs"]).toEqual(["changes"]);
  const steps = stepsOf(entry);
  const conditionOf = (run: string) => steps.find((step) => step["run"] === run)?.["if"];
  expect(conditionOf("bun run check:timed")).toBe(
    "${{ needs.changes.outputs.editor_only != 'true' }}",
  );
  expect(conditionOf("bun run check:fast")).toBe(
    "${{ needs.changes.outputs.editor_only == 'true' }}",
  );
  const upload = steps.find((step) => String(step["uses"]).startsWith("actions/upload-artifact@"));
  expect(upload?.["if"]).toBe("${{ needs.changes.outputs.editor_only != 'true' }}");
  // Every other step (checkout, tools, install, commit messages, scans) keeps its own condition.
  const gated = steps.filter((step) => String(step["if"]).includes("editor_only"));
  expect(gated).toHaveLength(3);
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
