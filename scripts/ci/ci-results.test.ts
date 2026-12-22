import { DISPATCH_REF_MESSAGE, requiredJobsSucceeded } from "./ci-results";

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
const EVENTS = ["pull_request", "push", "workflow_dispatch", "schedule", "", undefined];
/** planning#282: `main` is the integration branch since the early default-branch switch. */
const INTEGRATION = "refs/heads/main";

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
    ["push", INTEGRATION],
  ] as const) {
    expect(requiredJobsSucceeded(nonProduct(), event, ref)).toBe(true);
    expect(requiredJobsSucceeded({ ...nonProduct(), build: passing.build }, event, ref)).toBe(true);
    // A job that ran and failed still fails; `changes` and `checks` may never skip.
    for (const result of ["failure", "cancelled"]) {
      expect(requiredJobsSucceeded({ ...nonProduct(), smoke: { result } }, event, ref)).toBe(false);
      expect(requiredJobsSucceeded({ ...nonProduct(), build: { result } }, event, ref)).toBe(false);
      expect(requiredJobsSucceeded({ ...nonProduct(), checks: { result } }, event, ref)).toBe(
        false,
      );
    }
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
  for (const event of EVENTS.filter((value) => value !== "pull_request"))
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
  expect(requiredJobsSucceeded(nonProduct(), "workflow_dispatch", INTEGRATION)).toBe(false);
});

test("planning#203 a workflow_dispatch passes only on the integration branch; otherwise the ref only gates a push smoke skip", () => {
  expect(requiredJobsSucceeded(passing, "workflow_dispatch", "refs/heads/main")).toBe(true);
  for (const ref of [
    // planning#282: the retired integration branch is refused like any other.
    "refs/heads/feature/metro-rebuild",
    "refs/heads/ticket/metro-203-ci-browser-tiers",
    "refs/heads/feature/metro-rebuild-2",
    "refs/heads/xmain",
    "refs/tags/main",
    "refs/pull/199/merge",
    "feature/metro-rebuild",
    "",
    undefined,
  ])
    expect(requiredJobsSucceeded(passing, "workflow_dispatch", ref), String(ref)).toBe(false);
});

const script = new URL("./ci-results.ts", import.meta.url).pathname.replace(
  /^\/([A-Za-z]:)/u,
  "$1",
);
function runAggregate(value: string | undefined, event?: string, ref?: string) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  delete env["REQUIRED_JOB_RESULTS"];
  delete env["EVENT_NAME"];
  delete env["REF"];
  if (value !== undefined) env["REQUIRED_JOB_RESULTS"] = value;
  if (event !== undefined) env["EVENT_NAME"] = event;
  if (ref !== undefined) env["REF"] = ref;
  return Bun.spawnSync(["node", script], { env });
}

test("planning#203 the aggregate CLI reads the jobs, the event and the ref, and fails visibly", () => {
  expect(runAggregate(JSON.stringify(passing)).exitCode).toBe(0);
  const skippedSmoke = JSON.stringify(nonProduct());
  expect(runAggregate(skippedSmoke, "pull_request").exitCode).toBe(0);
  expect(runAggregate(skippedSmoke, "push").exitCode).not.toBe(0);
  // planning#260, planning#282: a push to the integration branch main may skip it; a push to another branch may not.
  expect(runAggregate(skippedSmoke, "push", INTEGRATION).exitCode).toBe(0);
  expect(runAggregate(skippedSmoke, "push", "refs/heads/feature/metro-rebuild").exitCode).not.toBe(
    0,
  );
  const dispatch = runAggregate(
    JSON.stringify(passing),
    "workflow_dispatch",
    "refs/heads/ticket/x",
  );
  expect(dispatch.exitCode).not.toBe(0);
  expect(dispatch.stderr.toString()).toContain(DISPATCH_REF_MESSAGE);
  for (const value of ["{bad", "null", undefined])
    expect(runAggregate(value).exitCode, String(value)).not.toBe(0);
});
