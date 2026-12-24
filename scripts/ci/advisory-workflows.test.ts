import { isRecord } from "../lib/guards";
import { record, workflow, workflowJob } from "../lib/test-support";

// When the security workflows run, what they scan and when they fail. Pins, permissions and caches are checked for every
// workflow by `lint:workflows` and ci-hardening.test.ts.

const jobs = (file: string) => Object.keys(record(workflow(file)["jobs"], "jobs"));
const steps = (file: string) => jobs(file).flatMap((id) => workflowJob(file, id).steps);

const BRANCHES = { branches: ["main"] };

test("each workflow runs on exactly its triggers", () => {
  expect(workflow("codeql.yml")["on"]).toEqual({
    pull_request: BRANCHES,
    push: BRANCHES,
    schedule: [{ cron: "29 4 * * 2" }],
  });
  // Never on pull requests, whose code would then hold the preview token.
  expect(workflow("scheduled-checks.yml")["on"]).toEqual({
    workflow_dispatch: null,
    schedule: [{ cron: "17 6 * * 1" }],
  });
});

test("the review and the audit fail on findings, never continue on error", () => {
  expect(workflowJob("codeql.yml", "review").job["if"]).toBe(
    "${{ github.event_name == 'pull_request' }}",
  );
  const action = steps("codeql.yml").find((step) =>
    String(step["uses"]).startsWith("actions/dependency-review-action@"),
  );
  expect(action?.["with"]).toMatchObject({ "fail-on-severity": "high" });
  const audit = steps("scheduled-checks.yml").find(
    (step) => step["run"] === "bun run scan:dependencies",
  );
  for (const step of [action, audit]) {
    expect(step).toBeDefined();
    expect(step?.["continue-on-error"]).toBeUndefined();
  }
  for (const file of ["codeql.yml", "scheduled-checks.yml"])
    for (const id of jobs(file))
      expect(workflowJob(file, id).job["continue-on-error"], file).toBeUndefined();
});

test("CodeQL analyzes the TypeScript and the workflows", () => {
  const { job } = workflowJob("codeql.yml", "analyze");
  expect(record(job["strategy"], "strategy")["matrix"]).toEqual({
    include: [
      { language: "javascript-typescript", "build-mode": "none" },
      { language: "actions", "build-mode": "none" },
    ],
  });
  const init = steps("codeql.yml").find((step) =>
    String(step["uses"]).startsWith("github/codeql-action/init@"),
  );
  expect(isRecord(init?.["with"]) ? init["with"]["languages"] : undefined).toBe(
    "${{ matrix.language }}",
  );
});
