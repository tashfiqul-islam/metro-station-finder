import { readFileSync } from "node:fs";

import { isRecord } from "../lib/guards";

// planning#214: when the advisory security workflows and the token check run, what they scan and when they fail.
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

const BRANCHES = { branches: ["feature/metro-rebuild", "main"] };

test("METRO-48, METRO-175, METRO-33 each workflow runs on exactly its triggers", () => {
  // A pull request trigger on the token check would hand the preview token to pull request code.
  expect(on("cloudflare-token-check.yml")).toEqual({
    workflow_dispatch: null,
    schedule: [{ cron: "17 6 * * 1" }],
  });
  expect(on("dependency-audit.yml")).toEqual({
    workflow_dispatch: null,
    schedule: [{ cron: "43 5 * * 1" }],
  });
  expect(on("codeql.yml")).toEqual({
    pull_request: BRANCHES,
    push: BRANCHES,
    schedule: [{ cron: "29 4 * * 2" }],
  });
  expect(on("dependency-review.yml")).toEqual({ pull_request: BRANCHES });
});

test("METRO-48 dependency review fails a pull request that adds a high or critical vulnerability", () => {
  expect(inputs("dependency-review.yml", "actions/dependency-review-action@")).toMatchObject({
    "fail-on-severity": "high",
  });
});

test("planning#214 neither the dependency review nor the audit step may continue on error", () => {
  const review = stepUsing("dependency-review.yml", "actions/dependency-review-action@");
  const audit = steps("dependency-audit.yml").find(
    (step) => step["run"] === "bun run scan:dependencies",
  );
  for (const step of [review, audit]) {
    expect(step).toBeDefined();
    expect(step?.["continue-on-error"]).toBeUndefined();
  }
});

test("planning#214 neither the dependency review job nor the audit job may continue on error", () => {
  for (const file of ["dependency-review.yml", "dependency-audit.yml"]) {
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

test("METRO-175 the weekly dependency audit runs the audit script", () => {
  expect(steps("dependency-audit.yml").map((step) => step["run"])).toContain(
    "bun run scan:dependencies",
  );
});
