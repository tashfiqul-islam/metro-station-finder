import { requiredJobsSucceeded } from "./ci-results";

const passing = {
  changes: { result: "success", outputs: { docs_only: "false" } },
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
const docsOnly = { ...passing, changes: { result: "success", outputs: { docs_only: "true" } } };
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
// METRO-90: the Firefox, WebKit and mobile-viewport smoke legs are one required `smoke` job with the same docs-only rule as build.
test("METRO-90 smoke skipped because the change is docs-only passes", () =>
  expect(requiredJobsSucceeded({ ...docsOnly, smoke: { result: "skipped" } })).toBe(true));
for (const docs_only of ["false", "", "TRUE", "1"]) {
  test(`METRO-90 an unexpected smoke skip fails when docs_only is ${JSON.stringify(docs_only)}`, () =>
    expect(
      requiredJobsSucceeded({
        ...passing,
        changes: { result: "success", outputs: { docs_only } },
        smoke: { result: "skipped" },
      }),
    ).toBe(false));
}
for (const result of ["failure", "cancelled"]) {
  test(`METRO-90 a ${result} smoke fails even on a docs-only change`, () =>
    expect(requiredJobsSucceeded({ ...docsOnly, smoke: { result } })).toBe(false));
}
// planning#203: the non-Chromium matrix runs only on push and manual dispatch, so a pull request skips `smoke`.
test("planning#203 smoke skipped on a pull request passes", () =>
  expect(requiredJobsSucceeded({ ...passing, smoke: { result: "skipped" } }, "pull_request")).toBe(
    true,
  ));
for (const event of ["push", "workflow_dispatch", "schedule", "", undefined]) {
  test(`planning#203 smoke skipped fails on ${JSON.stringify(event)} unless the change is docs-only`, () => {
    expect(requiredJobsSucceeded({ ...passing, smoke: { result: "skipped" } }, event)).toBe(false);
    expect(requiredJobsSucceeded({ ...docsOnly, smoke: { result: "skipped" } }, event)).toBe(true);
  });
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
          changes: { result, outputs: { docs_only: "false" } },
          smoke: { result: "skipped" },
        },
        "pull_request",
      ),
    ).toBe(false));
}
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
function runAggregate(value: string | undefined, event?: string) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  delete env["REQUIRED_JOB_RESULTS"];
  delete env["EVENT_NAME"];
  if (value !== undefined) env["REQUIRED_JOB_RESULTS"] = value;
  if (event !== undefined) env["EVENT_NAME"] = event;
  return Bun.spawnSync(["node", script], { env });
}
test("planning#203 aggregate CLI reads the event: a skipped smoke passes on a pull request only", () => {
  const skipped = JSON.stringify({ ...passing, smoke: { result: "skipped" } });
  expect(runAggregate(skipped, "pull_request").exitCode).toBe(0);
  expect(runAggregate(skipped, "push").exitCode).not.toBe(0);
  expect(runAggregate(skipped).exitCode).not.toBe(0);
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
