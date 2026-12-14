import { readFileSync } from "node:fs";

import { isRecord } from "../lib/guards";

// planning#214: what the advisory security workflows scan and when they fail. Pins, permissions, secrets and
// caches are checked for every workflow by `lint:workflows` and ci-hardening.test.ts, not here.

function steps(file: string): Record<string, unknown>[] {
  const doc: unknown = Bun.YAML.parse(readFileSync(`.github/workflows/${file}`, "utf8"));
  const jobs = isRecord(doc) && isRecord(doc["jobs"]) ? Object.values(doc["jobs"]) : [];
  return jobs.flatMap((job) =>
    isRecord(job) && Array.isArray(job["steps"])
      ? (job["steps"] as unknown[]).filter(isRecord)
      : [],
  );
}

function inputs(file: string, action: string): Record<string, unknown> {
  const step = steps(file).find((entry) => String(entry["uses"]).startsWith(action));
  return isRecord(step?.["with"]) ? step["with"] : {};
}

test("METRO-48 dependency review fails a pull request that adds a high or critical vulnerability", () => {
  expect(inputs("dependency-review.yml", "actions/dependency-review-action@")).toMatchObject({
    "fail-on-severity": "high",
  });
});

test("METRO-175 CodeQL analyzes the TypeScript and the workflows", () => {
  const doc: unknown = Bun.YAML.parse(readFileSync(".github/workflows/codeql.yml", "utf8"));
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
