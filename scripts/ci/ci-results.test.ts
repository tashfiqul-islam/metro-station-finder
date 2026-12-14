import { DISPATCH_REF_MESSAGE, requiredJobsSucceeded } from "./ci-results";

const passing = {
  // A scripts-only pull request: not docs-only, and web is untouched (planning#212).
  changes: { result: "success", outputs: { docs_only: "false", web: "false" } },
  checks: { result: "success" },
  build: { result: "success" },
  smoke: { result: "success" },
  security: { result: "success" },
};
test("aggregate accepts all required successes", () =>
  expect(requiredJobsSucceeded(passing)).toBe(true));
for (const job of Object.keys(passing)) {
  for (const result of ["failure", "cancelled", "skipped", "", "unknown"]) {
    test(`aggregate rejects ${job}: ${result}`, () =>
      expect(requiredJobsSucceeded({ ...passing, [job]: { result } })).toBe(false));
  }
  test(`aggregate rejects missing ${job}`, () => {
    const incomplete: Record<string, unknown> = { ...passing };
    delete incomplete[job];
    expect(requiredJobsSucceeded(incomplete)).toBe(false);
  });
}
const docsOnly = {
  ...passing,
  changes: { result: "success", outputs: { docs_only: "true", web: "false" } },
};
test("METRO-62 a build skipped because the change is docs-only passes", () =>
  expect(requiredJobsSucceeded({ ...docsOnly, build: { result: "skipped" } })).toBe(true));
test("METRO-62 a successful build on a docs-only change still passes", () =>
  expect(requiredJobsSucceeded(docsOnly)).toBe(true));
for (const docs_only of ["false", "", "TRUE", "1"]) {
  test(`METRO-62 an unexpected build skip fails when docs_only is ${JSON.stringify(docs_only)}`, () =>
    expect(
      requiredJobsSucceeded({
        ...passing,
        changes: { result: "success", outputs: { docs_only } },
        build: { result: "skipped" },
      }),
    ).toBe(false));
}
test("METRO-62 an unexpected build skip fails when changes has no outputs", () =>
  expect(
    requiredJobsSucceeded({
      ...passing,
      changes: { result: "success" },
      build: { result: "skipped" },
    }),
  ).toBe(false));
for (const result of ["failure", "cancelled"]) {
  test(`METRO-62 a ${result} build fails even on a docs-only change`, () =>
    expect(requiredJobsSucceeded({ ...docsOnly, build: { result } })).toBe(false));
}
// METRO-90: the Firefox, WebKit and mobile-viewport smoke legs are one required `smoke` job. A docs-only change is a
// pull request, so its skip passes there; on any other event (planning#203) even a docs-only claim does not excuse it.
test("METRO-90 smoke skipped because the change is docs-only passes on a pull request", () =>
  expect(requiredJobsSucceeded({ ...docsOnly, smoke: { result: "skipped" } }, "pull_request")).toBe(
    true,
  ));
test("planning#203 a docs-only smoke skip fails on every event but a pull request", () => {
  for (const event of ["push", "workflow_dispatch", "schedule", "", undefined])
    expect(
      requiredJobsSucceeded({ ...docsOnly, smoke: { result: "skipped" } }, event),
      String(event),
    ).toBe(false);
});
for (const result of ["failure", "cancelled"]) {
  test(`METRO-90 a ${result} smoke fails even on a docs-only change`, () =>
    expect(requiredJobsSucceeded({ ...docsOnly, smoke: { result } }, "pull_request")).toBe(false));
}
// planning#203: the non-Chromium matrix runs only on push and manual dispatch, so a pull request skips `smoke`.
test("planning#203 smoke skipped on a pull request passes", () =>
  expect(requiredJobsSucceeded({ ...passing, smoke: { result: "skipped" } }, "pull_request")).toBe(
    true,
  ));
for (const event of ["push", "workflow_dispatch", "schedule", "", undefined]) {
  test(`planning#203 smoke skipped fails on ${JSON.stringify(event)}`, () =>
    expect(requiredJobsSucceeded({ ...passing, smoke: { result: "skipped" } }, event)).toBe(false));
}
for (const event of ["pull_request", "push", "workflow_dispatch"]) {
  for (const result of ["failure", "cancelled", ""]) {
    test(`planning#203 a ${JSON.stringify(result)} smoke fails on ${event}`, () =>
      expect(requiredJobsSucceeded({ ...passing, smoke: { result } }, event)).toBe(false));
  }
  test(`planning#203 only smoke may be skipped for the browser tier on ${event}`, () => {
    for (const job of ["changes", "checks", "build", "security"])
      expect(requiredJobsSucceeded({ ...passing, [job]: { result: "skipped" } }, event)).toBe(
        false,
      );
  });
}
for (const result of ["failure", "cancelled", "skipped"]) {
  test(`planning#203 a skipped smoke on a pull request needs changes to have succeeded (${result})`, () =>
    expect(
      requiredJobsSucceeded(
        {
          ...passing,
          changes: { result, outputs: { docs_only: "false", web: "false" } },
          smoke: { result: "skipped" },
        },
        "pull_request",
      ),
    ).toBe(false));
}
// planning#212: a pull request that touches the web app, e2e or web dependencies must run every browser matrix.
const webPr = (web: string | undefined, extra: Record<string, unknown> = {}) => ({
  ...passing,
  changes: {
    result: "success",
    outputs: { docs_only: "false", ...(web === undefined ? {} : { web }) },
  },
  ...extra,
});
test("planning#212 a skipped smoke fails on a pull request that touches the web app", () =>
  expect(
    requiredJobsSucceeded(webPr("true", { smoke: { result: "skipped" } }), "pull_request"),
  ).toBe(false));
test("planning#212 a successful smoke passes on a pull request that touches the web app", () =>
  expect(requiredJobsSucceeded(webPr("true"), "pull_request")).toBe(true));
for (const web of ["", "TRUE", "True", "1", "yes", "False", " false", "null", undefined]) {
  test(`planning#212 a skipped smoke fails on a pull request when web is ${JSON.stringify(web)}`, () =>
    expect(
      requiredJobsSucceeded(webPr(web, { smoke: { result: "skipped" } }), "pull_request"),
    ).toBe(false));
}
test("planning#212 a skipped smoke fails when changes has no outputs or is not an object", () => {
  for (const changes of [{ result: "success" }, { result: "success", outputs: null }, null, "x"])
    expect(
      requiredJobsSucceeded({ ...passing, changes, smoke: { result: "skipped" } }, "pull_request"),
      JSON.stringify(changes),
    ).toBe(false);
});
test("planning#212 a docs-only claim does not excuse a skipped smoke when web is not false", () =>
  expect(
    requiredJobsSucceeded(
      {
        ...passing,
        changes: { result: "success", outputs: { docs_only: "true", web: "true" } },
        smoke: { result: "skipped" },
      },
      "pull_request",
    ),
  ).toBe(false));
test("planning#212 a skipped smoke passes only for web=false on a pull request", () => {
  const skipped = webPr("false", { smoke: { result: "skipped" } });
  expect(requiredJobsSucceeded(skipped, "pull_request")).toBe(true);
  for (const event of ["push", "workflow_dispatch", "schedule", "", undefined])
    expect(requiredJobsSucceeded(skipped, event), String(event)).toBe(false);
});
for (const job of ["checks", "security"]) {
  test(`METRO-62 a skipped ${job} fails even on a docs-only change`, () =>
    expect(requiredJobsSucceeded({ ...docsOnly, [job]: { result: "skipped" } })).toBe(false));
}
test("METRO-62 a docs-only claim cannot excuse a skipped build when changes did not succeed", () => {
  for (const result of ["failure", "cancelled", "skipped"])
    expect(
      requiredJobsSucceeded({
        ...docsOnly,
        changes: { result, outputs: { docs_only: "true" } },
        build: { result: "skipped" },
      }),
    ).toBe(false);
});
test("aggregate rejects an extra job that did not succeed", () =>
  expect(requiredJobsSucceeded({ ...passing, extra: { result: "failure" } })).toBe(false));
test("aggregate accepts an extra job that succeeded", () =>
  expect(requiredJobsSucceeded({ ...passing, extra: { result: "success" } })).toBe(true));
for (const value of [null, undefined, [], "success", {}, { checks: null }]) {
  test(`aggregate rejects malformed ${JSON.stringify(value)}`, () =>
    expect(requiredJobsSucceeded(value)).toBe(false));
}

const script = new URL("./ci-results.ts", import.meta.url).pathname.replace(
  /^\/([A-Za-z]:)/u,
  "$1",
);
// planning#203: a manual run counts only on an integration branch, so it cannot put a green gate on a ticket branch.
const INTEGRATION_REFS = ["refs/heads/feature/metro-rebuild", "refs/heads/main"];
test("planning#203 a workflow_dispatch passes only on an integration branch", () => {
  for (const ref of INTEGRATION_REFS)
    expect(requiredJobsSucceeded(passing, "workflow_dispatch", ref), ref).toBe(true);
  for (const ref of [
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
test("planning#203 the ref matters only for a workflow_dispatch", () => {
  for (const event of ["push", "pull_request"])
    expect(
      requiredJobsSucceeded(
        event === "push" ? passing : { ...passing, smoke: { result: "skipped" } },
        event,
        "refs/heads/ticket/x",
      ),
      event,
    ).toBe(true);
});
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
test("planning#203 aggregate CLI fails a dispatch on a ticket branch with a fixed message, even when every job passed", () => {
  const ok = runAggregate(
    JSON.stringify(passing),
    "workflow_dispatch",
    "refs/heads/feature/metro-rebuild",
  );
  expect(ok.exitCode).toBe(0);
  for (const ref of ["refs/heads/ticket/metro-203-ci-browser-tiers", undefined]) {
    const run = runAggregate(JSON.stringify(passing), "workflow_dispatch", ref);
    expect(run.exitCode, String(ref)).not.toBe(0);
    expect(run.stderr.toString(), String(ref)).toContain(DISPATCH_REF_MESSAGE);
  }
});
test("planning#203 aggregate CLI reads the event: a skipped smoke passes on a pull request only", () => {
  const skipped = JSON.stringify({ ...passing, smoke: { result: "skipped" } });
  expect(runAggregate(skipped, "pull_request").exitCode).toBe(0);
  expect(runAggregate(skipped, "push").exitCode).not.toBe(0);
  expect(runAggregate(skipped).exitCode).not.toBe(0);
});
test("planning#212 aggregate CLI fails a skipped smoke on a pull request that touches the web app", () => {
  const skipped = JSON.stringify(webPr("true", { smoke: { result: "skipped" } }));
  expect(runAggregate(skipped, "pull_request").exitCode).not.toBe(0);
});
test("aggregate CLI exits zero when every required job succeeded", () =>
  expect(runAggregate(JSON.stringify(passing)).exitCode).toBe(0));
for (const [name, value] of [
  ["a failed job", JSON.stringify({ ...passing, build: { result: "failure" } })],
  ["invalid JSON", "{bad"],
  ["JSON null", "null"],
  ["an unset variable", undefined],
] as const) {
  test(`aggregate CLI exits nonzero for ${name}`, () =>
    expect(runAggregate(value).exitCode).not.toBe(0));
}
