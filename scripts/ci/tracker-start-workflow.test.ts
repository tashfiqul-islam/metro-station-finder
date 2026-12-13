import { existsSync, readFileSync } from "node:fs";

import { isRecord } from "../lib/guards";

const SCRIPT = "scripts/ci/tracker-sync.ts";
const text = readFileSync(".github/workflows/tracker-start.yml", "utf8");

function record(value: unknown, what: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${what} is not an object`);
  return value;
}

function parsed() {
  const doc = record(Bun.YAML.parse(text), "workflow");
  const job = record(record(doc["jobs"], "jobs")["start"], "jobs.start");
  const steps = job["steps"];
  if (!Array.isArray(steps)) throw new Error("steps is not a list");
  return { doc, job, steps: (steps as unknown[]).map((s, i) => record(s, `step ${i}`)) };
}

function step(name: string): Record<string, unknown> {
  const found = parsed().steps.find((candidate) => candidate["name"] === name);
  if (found === undefined) throw new Error(`No step ${name}`);
  return found;
}

test("planning#202 AC2 it runs only on branch create, for ticket branches made by people", () => {
  expect(Object.keys(record(parsed().doc["on"], "on"))).toEqual(["create"]);
  for (const forbidden of ["pull_request", "workflow_run", "workflow_dispatch"])
    expect(text).not.toContain(forbidden);
  const condition = String(parsed().job["if"]);
  for (const term of [
    "vars.TRACKER_APP_CLIENT_ID != ''",
    "github.event.ref_type == 'branch'",
    "startsWith(github.event.ref, 'ticket/metro-')",
    "!endsWith(github.actor, '[bot]')",
    "github.event.sender.type != 'Bot'",
  ])
    expect(condition).toContain(term);
  expect(condition).not.toContain("||");
});

test("planning#202 it checks out the new branch tip without credentials and runs the shared script", () => {
  expect(step("Check out the new branch")["with"]).toEqual({
    ref: "${{ github.sha }}",
    "persist-credentials": false,
  });
  expect(existsSync(SCRIPT)).toBe(true);
  expect(step("Move the ticket to In Progress")["run"]).toBe(`node ${SCRIPT}`);
});

test("planning#202 only the sync step receives the token, and nothing installs dependencies", () => {
  const holders = parsed().steps.filter((candidate) =>
    JSON.stringify(candidate).includes("steps.token.outputs.token"),
  );
  expect(holders.map((candidate) => candidate["name"])).toEqual(["Move the ticket to In Progress"]);
  expect(text).not.toContain("bootstrap");
  expect(text).not.toMatch(/\bbun (?:install|i)\b/u);
  expect(String(record(parsed().job["concurrency"], "concurrency")["cancel-in-progress"])).toBe(
    "false",
  );
});
