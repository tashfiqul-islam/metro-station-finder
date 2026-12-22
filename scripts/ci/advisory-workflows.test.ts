import { readFileSync } from "node:fs";

import { isRecord } from "../lib/guards";

// planning#214: when the security workflows and the token check run, what they scan and when they fail.
// Pins, permissions, secrets and caches are checked for every workflow by `lint:workflows` and ci-hardening.test.ts.

function parse(file: string): Record<string, unknown> {
  const doc: unknown = Bun.YAML.parse(readFileSync(`.github/workflows/${file}`, "utf8"));
  if (!isRecord(doc)) throw new Error(`${file} is not an object`);
  return doc;
}

function jobsOf(file: string): Record<string, unknown> {
  const jobs = parse(file)["jobs"];
  if (!isRecord(jobs)) throw new Error(`${file} has no jobs`);
  return jobs;
}

const jobs = (file: string) => Object.values(jobsOf(file));
const job = (file: string, id: string) => jobsOf(file)[id];
const steps = (file: string) =>
  jobs(file).flatMap((entry) =>
    isRecord(entry) && Array.isArray(entry["steps"])
      ? (entry["steps"] as unknown[]).filter(isRecord)
      : [],
  );

// planning#282: main is the only integration branch.
const BRANCHES = { branches: ["main"] };

test("METRO-48, METRO-175, METRO-33, planning#325 each workflow runs on exactly its triggers", () => {
  expect(parse("codeql.yml")["on"]).toEqual({
    pull_request: BRANCHES,
    push: BRANCHES,
    schedule: [{ cron: "29 4 * * 2" }],
  });
  // planning#330: never on pull requests, whose code would then hold the preview token.
  expect(parse("scheduled-checks.yml")["on"]).toEqual({
    workflow_dispatch: null,
    schedule: [{ cron: "17 6 * * 1" }],
  });
});

test("METRO-48, METRO-175, planning#214, planning#325 the review and the audit fail on findings, never continue on error", () => {
  const review = job("codeql.yml", "review");
  expect(isRecord(review) && review["if"]).toBe("${{ github.event_name == 'pull_request' }}");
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
    for (const entry of jobs(file))
      expect(isRecord(entry) ? entry["continue-on-error"] : true, file).toBeUndefined();
});

test("METRO-175 CodeQL analyzes the TypeScript and the workflows", () => {
  const analyze = job("codeql.yml", "analyze");
  const strategy = isRecord(analyze) ? analyze["strategy"] : undefined;
  expect(isRecord(strategy) ? strategy["matrix"] : undefined).toEqual({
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
