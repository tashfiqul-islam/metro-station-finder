import { readFileSync } from "node:fs";

import { isRecord } from "../lib/guards";

// planning#214: when the security workflows and the token check run, what they scan and when they fail.
// Pins, permissions, secrets and caches are checked for every workflow by `lint:workflows` and ci-hardening.test.ts.

function parse(file: string): unknown {
  return Bun.YAML.parse(readFileSync(`.github/workflows/${file}`, "utf8"));
}

function steps(file: string): Record<string, unknown>[] {
  const doc = parse(file);
  const jobs = isRecord(doc) && isRecord(doc["jobs"]) ? Object.values(doc["jobs"]) : [];
  return jobs.flatMap((job) =>
    isRecord(job) && Array.isArray(job["steps"])
      ? (job["steps"] as unknown[]).filter(isRecord)
      : [],
  );
}

function stepUsing(file: string, action: string): Record<string, unknown> {
  const step = steps(file).find((entry) => String(entry["uses"]).startsWith(action));
  if (step === undefined) throw new Error(`${file} has no ${action} step`);
  return step;
}

function inputs(file: string, action: string): Record<string, unknown> {
  const step = stepUsing(file, action);
  return isRecord(step["with"]) ? step["with"] : {};
}

function on(file: string): unknown {
  const doc = parse(file);
  return isRecord(doc) ? doc["on"] : undefined;
}

// planning#282: main is the only integration branch since the default-branch switch.
const BRANCHES = { branches: ["main"] };

test("METRO-48, METRO-175, METRO-33, planning#325 each workflow runs on exactly its triggers", () => {
  expect(on("codeql.yml")).toEqual({
    pull_request: BRANCHES,
    push: BRANCHES,
    schedule: [{ cron: "29 4 * * 2" }],
  });
  // planning#299: never on pull requests, whose code would then hold the Google credential or the preview token.
  expect(on("google-quota-drift.yml")).toEqual({
    workflow_dispatch: null,
    schedule: [{ cron: "23 5 * * *" }, { cron: "17 6 * * 1" }],
  });
});

test("planning#325 the token check and the audit run weekly or by hand; the dependency review on pull requests", () => {
  const doc = parse("google-quota-drift.yml");
  const jobs = isRecord(doc) && isRecord(doc["jobs"]) ? doc["jobs"] : {};
  for (const id of ["token", "audit"]) {
    const job = jobs[id];
    expect(isRecord(job) ? job["if"] : undefined, id).toBe(
      "${{ github.event_name == 'workflow_dispatch' || github.event.schedule == '17 6 * * 1' }}",
    );
  }
  const codeql = parse("codeql.yml");
  const review =
    isRecord(codeql) && isRecord(codeql["jobs"]) ? codeql["jobs"]["review"] : undefined;
  expect(isRecord(review) ? review["if"] : undefined).toBe(
    "${{ github.event_name == 'pull_request' }}",
  );
});

test("METRO-48 dependency review fails a pull request that adds a high or critical vulnerability", () => {
  expect(inputs("codeql.yml", "actions/dependency-review-action@")).toMatchObject({
    "fail-on-severity": "high",
  });
});

test("METRO-175, planning#214 the audit runs the audit script; neither it nor the review may continue on error", () => {
  const review = stepUsing("codeql.yml", "actions/dependency-review-action@");
  const audit = steps("google-quota-drift.yml").find(
    (step) => step["run"] === "bun run scan:dependencies",
  );
  for (const step of [review, audit]) {
    expect(step).toBeDefined();
    expect(step?.["continue-on-error"]).toBeUndefined();
  }
  for (const file of ["codeql.yml", "google-quota-drift.yml"]) {
    const doc = parse(file);
    const jobs = isRecord(doc) && isRecord(doc["jobs"]) ? Object.values(doc["jobs"]) : [];
    expect(jobs.length, file).toBeGreaterThan(0);
    for (const job of jobs)
      expect(isRecord(job) ? job["continue-on-error"] : true, file).toBeUndefined();
  }
});

test("METRO-175 CodeQL analyzes the TypeScript and the workflows", () => {
  const doc = parse("codeql.yml");
  const job = isRecord(doc) && isRecord(doc["jobs"]) ? doc["jobs"]["analyze"] : undefined;
  const strategy = isRecord(job) ? job["strategy"] : undefined;
  const matrix = isRecord(strategy) ? strategy["matrix"] : undefined;
  expect(isRecord(matrix) ? matrix["include"] : undefined).toEqual([
    { language: "javascript-typescript", "build-mode": "none" },
    { language: "actions", "build-mode": "none" },
  ]);
  expect(inputs("codeql.yml", "github/codeql-action/init@")["languages"]).toBe(
    "${{ matrix.language }}",
  );
});
