import { fileURLToPath } from "node:url";

import { DISPATCH_REF_MESSAGE, requiredJobsSucceeded, runCiResults } from "./ci-results";

const passing = {
  // A product change: everything ran (planning#328).
  changes: { result: "success", outputs: { product: "true" } },
  checks: { result: "success" },
  build: { result: "success" },
  smoke: { result: "success" },
};
const skipped = { result: "skipped" };
/** A run whose `changes` job reported `product`, with build and smoke skipped. */
const nonProduct = (product = "false", result = "success") => ({
  ...passing,
  changes: { result, outputs: { product } },
  build: skipped,
  smoke: skipped,
});
/** planning#282: `main` is the integration branch. */
const MAIN = "refs/heads/main";

test("aggregate accepts all required successes and an extra successful job", () => {
  expect(requiredJobsSucceeded(passing)).toBe(true);
  expect(requiredJobsSucceeded({ ...passing, extra: { result: "success" } })).toBe(true);
  expect(requiredJobsSucceeded(passing, "push", "refs/heads/ticket/x")).toBe(true);
});

test("aggregate rejects any required job that failed, was cancelled, skipped, unknown or missing", () => {
  for (const job of Object.keys(passing)) {
    for (const result of ["failure", "cancelled", "skipped", "", "unknown"])
      expect(requiredJobsSucceeded({ ...passing, [job]: { result } }), `${job} ${result}`).toBe(
        false,
      );
    const incomplete: Record<string, unknown> = { ...passing };
    delete incomplete[job];
    expect(requiredJobsSucceeded(incomplete), `missing ${job}`).toBe(false);
  }
  expect(requiredJobsSucceeded({ ...passing, extra: { result: "failure" } })).toBe(false);
  for (const value of [null, undefined, [], "success", {}, { checks: null }])
    expect(requiredJobsSucceeded(value), JSON.stringify(value)).toBe(false);
});

test("planning#328 a pull request or main push with product exactly false may skip build and smoke", () => {
  for (const [event, ref] of [
    ["pull_request", undefined],
    ["push", MAIN],
  ] as const) {
    expect(requiredJobsSucceeded(nonProduct(), event, ref)).toBe(true);
    expect(requiredJobsSucceeded({ ...nonProduct(), build: passing.build }, event, ref)).toBe(true);
    // A job that ran and failed still fails; `changes` and `checks` may never skip.
    for (const job of ["build", "smoke", "checks"])
      for (const result of ["failure", "cancelled"])
        expect(requiredJobsSucceeded({ ...nonProduct(), [job]: { result } }, event, ref)).toBe(
          false,
        );
    expect(requiredJobsSucceeded({ ...nonProduct(), checks: skipped }, event, ref)).toBe(false);
  }
});

test("planning#328 a skip fails unless changes succeeded with product exactly false", () => {
  for (const product of ["true", "", "FALSE", "False", " false", "0"])
    expect(requiredJobsSucceeded(nonProduct(product), "pull_request"), product).toBe(false);
  for (const result of ["failure", "cancelled", "skipped"])
    expect(requiredJobsSucceeded(nonProduct("false", result), "pull_request"), result).toBe(false);
  for (const changes of [
    { result: "success" },
    { result: "success", outputs: {} },
    { result: "success", outputs: null },
    null,
    "x",
  ])
    expect(
      requiredJobsSucceeded({ ...nonProduct(), changes }, "pull_request"),
      JSON.stringify(changes),
    ).toBe(false);
});

test("planning#328 a skip fails on every other event or ref, a dispatch on main included", () => {
  for (const event of ["push", "workflow_dispatch", "schedule", "", undefined])
    expect(requiredJobsSucceeded(nonProduct(), event), String(event)).toBe(false);
  for (const ref of [
    "refs/heads/feature/metro-rebuild",
    "refs/heads/main-2",
    "refs/tags/main",
    "main",
    "",
    undefined,
  ])
    expect(requiredJobsSucceeded(nonProduct(), "push", ref), String(ref)).toBe(false);
  expect(requiredJobsSucceeded(nonProduct(), "workflow_dispatch", MAIN)).toBe(false);
});

test("planning#203 a workflow_dispatch passes only on main, and the CLI says why", () => {
  expect(requiredJobsSucceeded(passing, "workflow_dispatch", MAIN)).toBe(true);
  for (const ref of [
    // planning#282: the retired integration branch is refused like any other.
    "refs/heads/feature/metro-rebuild",
    "refs/heads/ticket/metro-203-ci-browser-tiers",
    "refs/heads/feature/metro-rebuild-2",
    "feature/metro-rebuild",
    "refs/heads/xmain",
    "refs/tags/main",
    "refs/pull/199/merge",
    "main",
    "",
    undefined,
  ])
    expect(requiredJobsSucceeded(passing, "workflow_dispatch", ref), String(ref)).toBe(false);
  const env = { REQUIRED_JOB_RESULTS: JSON.stringify(passing), EVENT_NAME: "workflow_dispatch" };
  expect(() => runCiResults({ ...env, REF: "refs/heads/ticket/x" })).toThrow(DISPATCH_REF_MESSAGE);
});

const runEntry = (value: string) =>
  Bun.spawnSync(["node", fileURLToPath(new URL("./ci-results.ts", import.meta.url))], {
    env: { ...process.env, REQUIRED_JOB_RESULTS: value, EVENT_NAME: "", REF: "" },
  }).exitCode;

test("planning#203 the aggregate CLI reads the jobs, the event and the ref, and fails visibly", () => {
  const log = jest.spyOn(console, "log").mockImplementation(() => {});
  try {
    const skippedSmoke = JSON.stringify(nonProduct());
    runCiResults({ REQUIRED_JOB_RESULTS: skippedSmoke, EVENT_NAME: "pull_request" });
    // planning#260, planning#282: a push to main may skip it; a push to another branch may not.
    runCiResults({ REQUIRED_JOB_RESULTS: skippedSmoke, EVENT_NAME: "push", REF: MAIN });
    expect(log).toHaveBeenCalledTimes(2);
  } finally {
    log.mockRestore();
  }
  for (const env of [
    { REQUIRED_JOB_RESULTS: JSON.stringify(nonProduct()), EVENT_NAME: "push" },
    {
      REQUIRED_JOB_RESULTS: JSON.stringify(nonProduct()),
      EVENT_NAME: "push",
      REF: "refs/heads/feature/metro-rebuild",
    },
    { REQUIRED_JOB_RESULTS: "null" },
    {},
  ])
    expect(() => runCiResults(env), JSON.stringify(env)).toThrow("did not all succeed");
  expect(() => runCiResults({ REQUIRED_JOB_RESULTS: "{bad" })).toThrow(SyntaxError);
  // The process entry must run: a script that exits 0 without checking would pass every gate.
  expect(runEntry(JSON.stringify(passing))).toBe(0);
  expect(runEntry("null")).not.toBe(0);
});
