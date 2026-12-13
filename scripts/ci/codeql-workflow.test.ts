import { readFileSync } from "node:fs";

import { isRecord } from "../lib/guards";
import {
  botExclusionViolations,
  concurrencyViolations,
  credentialedCacheViolations,
  isCredentialed,
  toParsedWorkflow,
} from "./workflow-policy";

const FILE = ".github/workflows/codeql.yml";
const text = readFileSync(FILE, "utf8");
const doc: unknown = Bun.YAML.parse(text);
const parsed = toParsedWorkflow("codeql.yml", doc);

const CHECKOUT = "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1";
const INIT = "github/codeql-action/init@819595899d1cfe1cc8699600736abce75d59edb3";
const ANALYZE = "github/codeql-action/analyze@819595899d1cfe1cc8699600736abce75d59edb3";

function record(value: unknown, what: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${what} is not an object`);
  return value;
}

function analyzeJob() {
  const jobs = Object.values(parsed.jobs);
  if (jobs.length !== 1) throw new Error(`Expected exactly one job, got ${jobs.length}`);
  const job = record(jobs[0], "job");
  const steps = job["steps"];
  if (!Array.isArray(steps)) throw new Error("steps is not a list");
  return { job, steps: (steps as unknown[]).map((s, i) => record(s, `step ${i}`)) };
}

function usesLine(action: string): string | undefined {
  return text.split("\n").find((line) => line.includes(`uses: ${action}`));
}

test("METRO-175 CodeQL runs on pull requests and pushes to both integration branches, plus weekly", () => {
  const triggers = record(parsed.doc["on"], "on");
  expect(new Set(Object.keys(triggers))).toEqual(new Set(["pull_request", "push", "schedule"]));
  for (const event of ["pull_request", "push"])
    expect(record(triggers[event], event)["branches"]).toEqual(["feature/metro-rebuild", "main"]);
  const schedule = triggers["schedule"];
  expect(Array.isArray(schedule) && schedule.length).toBe(1);
  expect(text).not.toMatch(/branches:[^\n]*master/u);
});

test("METRO-175 permissions are empty at workflow level; the job reads contents and writes only security-events", () => {
  expect(parsed.doc["permissions"]).toEqual({});
  const { job } = analyzeJob();
  expect(job["permissions"]).toEqual({ contents: "read", "security-events": "write" });
});

test("METRO-175 languages are javascript-typescript and actions, both without a build", () => {
  const { job } = analyzeJob();
  const matrix = record(record(job["strategy"], "strategy")["matrix"], "matrix");
  expect(record(job["strategy"], "strategy")["fail-fast"]).toBe(false);
  expect(matrix["include"]).toEqual([
    { language: "javascript-typescript", "build-mode": "none" },
    { language: "actions", "build-mode": "none" },
  ]);
});

test("METRO-175 every action is pinned to a full commit with its version comment, every step is named", () => {
  const { steps } = analyzeJob();
  expect(steps.map((step) => step["uses"])).toEqual([CHECKOUT, INIT, ANALYZE]);
  expect(usesLine(CHECKOUT)?.trimEnd().endsWith("# v7.0.1")).toBe(true);
  expect(usesLine(INIT)?.trimEnd().endsWith("# v4.39.6")).toBe(true);
  expect(usesLine(ANALYZE)?.trimEnd().endsWith("# v4.39.6")).toBe(true);
  for (const step of steps)
    expect(typeof step["name"] === "string" && step["name"] !== "").toBe(true);
  const [checkout = {}, init = {}, analyze = {}] = steps;
  expect(record(checkout["with"], "with")["persist-credentials"]).toBe(false);
  expect(record(init["with"], "with")).toEqual({
    languages: "${{ matrix.language }}",
    "build-mode": "${{ matrix.build-mode }}",
  });
  expect(record(analyze["with"], "with")["category"]).toBe("/language:${{ matrix.language }}");
});

test("METRO-175 no secrets, no environment, no cache, no local action: the job holds no credential", () => {
  const { job, steps } = analyzeJob();
  expect(JSON.stringify(parsed.doc)).not.toMatch(/secrets|CLOUDFLARE_|PLANE_|cache/u);
  expect(job["environment"]).toBeUndefined();
  expect(job["secrets"]).toBeUndefined();
  expect(parsed.doc["env"]).toBeUndefined();
  for (const step of steps) {
    const uses = typeof step["uses"] === "string" ? step["uses"] : "";
    expect(uses.startsWith("./")).toBe(false);
    expect(uses.startsWith("actions/cache")).toBe(false);
    expect(uses.startsWith("jdx/mise-action")).toBe(false);
  }
  expect(isCredentialed(parsed, job)).toBe(false);
  expect(credentialedCacheViolations([parsed])).toEqual([]);
  expect(botExclusionViolations([parsed])).toEqual([]);
  expect(concurrencyViolations([parsed])).toEqual([]);
});

test("METRO-175 CodeQL is advisory: not in the Quality gates aggregate and not a job of quality.yml", () => {
  const quality = readFileSync(".github/workflows/quality.yml", "utf8");
  const jobs = record(record(Bun.YAML.parse(quality), "quality")["jobs"], "jobs");
  expect(record(jobs["quality"], "quality")["needs"]).toEqual([
    "changes",
    "checks",
    "build",
    "smoke",
    "security",
  ]);
  expect(quality).not.toMatch(/codeql/iu);
});
