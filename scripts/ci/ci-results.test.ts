import { DISPATCH_REF_MESSAGE, requiredJobsSucceeded } from "./ci-results";

const passing = {
  // A scripts-only pull request: not docs-only, and web is untouched (planning#212).
  changes: { result: "success", outputs: { docs_only: "false", web: "false" } },
  checks: { result: "success" },
  build: { result: "success" },
  smoke: { result: "success" },
};
const docsOnly = {
  ...passing,
  changes: { result: "success", outputs: { docs_only: "true", web: "false" } },
};
const skipped = { result: "skipped" };
/** A pull request whose `changes` job reported `web` (left out when undefined). */
const webPr = (web: string | undefined, extra: Record<string, unknown> = {}) => ({
  ...passing,
  changes: {
    result: "success",
    outputs: { docs_only: "false", ...(web === undefined ? {} : { web }) },
  },
  ...extra,
});
const EVENTS = ["pull_request", "push", "workflow_dispatch", "schedule", "", undefined];

test("aggregate accepts all required successes, an extra successful job, and the allowed skips", () => {
  expect(requiredJobsSucceeded(passing)).toBe(true);
  expect(requiredJobsSucceeded({ ...passing, extra: { result: "success" } })).toBe(true);
  // METRO-62: a docs-only change may skip the build.
  expect(requiredJobsSucceeded({ ...docsOnly, build: skipped })).toBe(true);
  // planning#203, planning#212: a pull request that leaves the web app alone may skip smoke.
  expect(requiredJobsSucceeded({ ...passing, smoke: skipped }, "pull_request")).toBe(true);
  expect(requiredJobsSucceeded({ ...docsOnly, smoke: skipped }, "pull_request")).toBe(true);
});

/** planning#318: an editor-only pull request; `changes` reports web "false" because no web path changed. */
const editorOnly = {
  ...passing,
  changes: {
    result: "success",
    outputs: { docs_only: "false", web: "false", editor_only: "true" },
  },
};

test("planning#318 an editor-only change passes with build and smoke skipped and fails if a job that ran failed", () => {
  const editorRun = { ...editorOnly, build: skipped, smoke: skipped };
  expect(requiredJobsSucceeded(editorRun, "pull_request")).toBe(true);
  expect(requiredJobsSucceeded(editorRun, "push", "refs/heads/main")).toBe(true);
  for (const result of ["failure", "cancelled", "skipped"]) {
    const changes = { ...editorRun.changes, result };
    expect(requiredJobsSucceeded({ ...editorRun, changes }, "pull_request"), result).toBe(false);
    expect(
      requiredJobsSucceeded({ ...editorRun, checks: { result } }, "pull_request"),
      result,
    ).toBe(false);
  }
  for (const result of ["failure", "cancelled"])
    expect(requiredJobsSucceeded({ ...editorRun, build: { result } }, "pull_request"), result).toBe(
      false,
    );
  // Only exactly "true" from a successful `changes` lets the build skip.
  for (const editor_only of ["false", "", "TRUE", "1", undefined])
    expect(
      requiredJobsSucceeded(
        {
          ...editorRun,
          changes: {
            result: "success",
            outputs: { docs_only: "false", web: "false", editor_only },
          },
        },
        "pull_request",
      ),
      String(editor_only),
    ).toBe(false);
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

test("METRO-62 a build skip passes only when changes succeeded with docs_only exactly true", () => {
  for (const changes of [
    ...["false", "", "TRUE", "1"].map((docs_only) => ({
      result: "success",
      outputs: { docs_only },
    })),
    { result: "success" },
    ...["failure", "cancelled", "skipped"].map((result) => ({
      result,
      outputs: { docs_only: "true" },
    })),
  ])
    expect(
      requiredJobsSucceeded({ ...passing, changes, build: skipped }),
      JSON.stringify(changes),
    ).toBe(false);
  for (const job of ["checks"])
    expect(requiredJobsSucceeded({ ...docsOnly, [job]: skipped }), job).toBe(false);
  for (const result of ["failure", "cancelled"])
    expect(requiredJobsSucceeded({ ...docsOnly, build: { result } }), result).toBe(false);
});

test("planning#203 a smoke skip fails on every event but a pull request, even on a docs-only change", () => {
  for (const event of EVENTS.slice(1)) {
    expect(requiredJobsSucceeded({ ...passing, smoke: skipped }, event), String(event)).toBe(false);
    expect(requiredJobsSucceeded({ ...docsOnly, smoke: skipped }, event), String(event)).toBe(
      false,
    );
  }
});

/** planning#282: `main` is the integration branch since the early default-branch switch. */
const INTEGRATION = "refs/heads/main";

test("planning#260 an integration-branch push may skip smoke and build exactly like a pull request", () => {
  expect(requiredJobsSucceeded({ ...passing, smoke: skipped }, "push", INTEGRATION)).toBe(true);
  expect(
    requiredJobsSucceeded({ ...docsOnly, build: skipped, smoke: skipped }, "push", INTEGRATION),
  ).toBe(true);
  // A web push cannot skip it, nor can a push whose `changes` job did not succeed with web exactly "false".
  for (const web of ["true", "", "False", undefined])
    expect(
      requiredJobsSucceeded(webPr(web, { smoke: skipped }), "push", INTEGRATION),
      String(web),
    ).toBe(false);
  for (const result of ["failure", "cancelled", "skipped"])
    expect(
      requiredJobsSucceeded(
        {
          ...passing,
          changes: { result, outputs: { docs_only: "false", web: "false" } },
          smoke: skipped,
        },
        "push",
        INTEGRATION,
      ),
      result,
    ).toBe(false);
  // A ran-and-failed browser job still fails the gate.
  for (const result of ["failure", "cancelled"])
    expect(requiredJobsSucceeded({ ...passing, smoke: { result } }, "push", INTEGRATION)).toBe(
      false,
    );
  // Any other ref, the retired integration branch included, and a dispatch on the integration ref must run the matrix.
  for (const ref of [
    "refs/heads/feature/metro-rebuild",
    "refs/heads/main-2",
    "refs/tags/main",
    "main",
    "",
    undefined,
  ])
    expect(requiredJobsSucceeded({ ...passing, smoke: skipped }, "push", ref), String(ref)).toBe(
      false,
    );
  expect(
    requiredJobsSucceeded({ ...passing, smoke: skipped }, "workflow_dispatch", INTEGRATION),
  ).toBe(false);
});

test("planning#203 only smoke may skip for the browser tier, and a failed smoke always fails", () => {
  for (const event of EVENTS) {
    for (const job of ["changes", "checks", "build"])
      expect(requiredJobsSucceeded({ ...passing, [job]: skipped }, event), job).toBe(false);
    for (const result of ["failure", "cancelled", ""])
      expect(requiredJobsSucceeded({ ...docsOnly, smoke: { result } }, event), result).toBe(false);
  }
});

test("planning#212 a pull request smoke skip needs changes to have succeeded with web exactly false", () => {
  for (const web of ["true", "", "TRUE", "1", "False", " false", "null", undefined])
    expect(requiredJobsSucceeded(webPr(web, { smoke: skipped }), "pull_request"), String(web)).toBe(
      false,
    );
  expect(requiredJobsSucceeded(webPr("true"), "pull_request")).toBe(true);
  for (const changes of [
    ...["failure", "cancelled", "skipped"].map((result) => ({
      result,
      outputs: { docs_only: "false", web: "false" },
    })),
    { result: "success", outputs: { docs_only: "true", web: "true" } },
    { result: "success" },
    { result: "success", outputs: null },
    null,
    "x",
  ])
    expect(
      requiredJobsSucceeded({ ...passing, changes, smoke: skipped }, "pull_request"),
      JSON.stringify(changes),
    ).toBe(false);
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
  expect(requiredJobsSucceeded(passing, "push", "refs/heads/ticket/x")).toBe(true);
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
  const skippedSmoke = JSON.stringify({ ...passing, smoke: skipped });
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
