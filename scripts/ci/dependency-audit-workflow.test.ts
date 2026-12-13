import { readFileSync } from "node:fs";

import { isRecord } from "../lib/guards";
import {
  concurrencyViolations,
  credentialedCacheViolations,
  isCredentialed,
  toParsedWorkflow,
} from "./workflow-policy";

const FILE = ".github/workflows/dependency-audit.yml";
const text = readFileSync(FILE, "utf8");
const parsed = toParsedWorkflow("dependency-audit.yml", Bun.YAML.parse(text));

function record(value: unknown, what: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${what} is not an object`);
  return value;
}

function auditJob() {
  const jobs = Object.values(parsed.jobs);
  if (jobs.length !== 1) throw new Error(`Expected exactly one job, got ${jobs.length}`);
  const job = record(jobs[0], "job");
  const steps = job["steps"];
  if (!Array.isArray(steps)) throw new Error("steps is not a list");
  return { job, steps: (steps as unknown[]).map((s, i) => record(s, `step ${i}`)) };
}

test("METRO-175 the audit runs weekly and by hand, never on a pull request or push", () => {
  const triggers = record(parsed.doc["on"], "on");
  expect(new Set(Object.keys(triggers))).toEqual(new Set(["schedule", "workflow_dispatch"]));
  const schedule = triggers["schedule"];
  if (!Array.isArray(schedule) || schedule.length !== 1) throw new Error("expected one schedule");
  const entry = record(schedule[0], "schedule entry");
  expect(String(entry["cron"]).split(" ")[4]).toMatch(/^[0-7]$/u);
});

test("METRO-175 the audit runs bun run scan:dependencies on a read-only job with no secret", () => {
  expect(parsed.doc["permissions"]).toEqual({});
  const { job, steps } = auditJob();
  expect(job["permissions"]).toEqual({ contents: "read" });
  expect(steps.map((step) => step["run"]).filter(Boolean)).toEqual([
    "bun run bootstrap",
    "bun run scan:dependencies",
  ]);
  expect(JSON.stringify(parsed.doc)).not.toMatch(/secrets|CLOUDFLARE_|PLANE_/u);
  expect(job["environment"]).toBeUndefined();
  expect(isCredentialed(parsed, job)).toBe(false);
  expect(credentialedCacheViolations([parsed])).toEqual([]);
  expect(concurrencyViolations([parsed])).toEqual([]);
});

test("METRO-175 the audit pins every action to a full commit and persists no checkout credential", () => {
  const { steps } = auditJob();
  for (const step of steps)
    expect(typeof step["name"] === "string" && step["name"] !== "").toBe(true);
  const uses = steps
    .map((step) => step["uses"])
    .filter((value): value is string => typeof value === "string");
  expect(uses).toHaveLength(2);
  for (const value of uses) expect(value).toMatch(/@[0-9a-f]{40}$/u);
  const checkout = steps.find((step) => String(step["uses"]).startsWith("actions/checkout@"));
  expect(record(record(checkout, "checkout")["with"], "with")["persist-credentials"]).toBe(false);
});

test("METRO-175 the audit is advisory: not a job of quality.yml and not in its needs", () => {
  const quality = readFileSync(".github/workflows/quality.yml", "utf8");
  expect(quality).not.toContain("dependency-audit");
  const jobs = record(record(Bun.YAML.parse(quality), "quality")["jobs"], "jobs");
  expect(record(jobs["quality"], "quality")["needs"]).toEqual([
    "changes",
    "checks",
    "build",
    "smoke",
    "security",
  ]);
});
