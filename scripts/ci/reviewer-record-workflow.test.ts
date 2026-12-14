import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { isRecord } from "../lib/guards";

const text = readFileSync(".github/workflows/reviewer-record.yml", "utf8");

function record(value: unknown, what: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${what} is not an object`);
  return value;
}

function parsedJob(id: string) {
  const doc = record(Bun.YAML.parse(text), "workflow");
  const jobs = record(doc["jobs"], "jobs");
  const job = record(jobs[id], `jobs.${id}`);
  const steps = job["steps"];
  if (!Array.isArray(steps)) throw new Error("steps is not a list");
  return { doc, jobs, job, steps: (steps as unknown[]).map((s, i) => record(s, `step ${i}`)) };
}

/** The evaluate job: the one that checks out code and runs third-party actions. */
const parsed = () => parsedJob("evaluate");

test("planning#211 the workflow is named Reviewer record and has the start, evaluate and finish jobs", () => {
  const { doc, jobs, job } = parsed();
  expect(doc["name"]).toBe("Reviewer record");
  expect(Object.keys(jobs)).toEqual(["start", "evaluate", "finish"]);
  // No job is named like the required check, or its own result would compete with the check run; a skipped or
  // neutral job would count as success, so evaluate has no `if` either.
  expect(Object.values(jobs).map((entry) => record(entry, "job")["name"])).toEqual([
    "Start the Reviewer record",
    "Evaluate the Reviewer record",
    "Finish the Reviewer record",
  ]);
  expect(job["if"]).toBeUndefined();
});

test("METRO-36 it runs only on pull_request, including body edits", () => {
  const { doc } = parsed();
  const on = record(doc["on"], "on");
  expect(Object.keys(on)).toEqual(["pull_request"]);
  const pr = record(on["pull_request"], "on.pull_request");
  expect(pr["types"]).toEqual(["opened", "edited", "synchronize", "reopened"]);
  expect(pr["branches"]).toEqual(["feature/metro-rebuild", "main"]);
});

test("METRO-36 it has its own per-pull-request concurrency group, not the Quality one", () => {
  const { doc } = parsed();
  expect(doc["concurrency"]).toEqual({
    group: "reviewer-record-${{ github.event.pull_request.number }}",
    // planning#217: a cancelled run could leave its check run in progress, so runs queue instead.
    "cancel-in-progress": false,
  });
});

test("planning#211 start has one gh api step that creates the check run in_progress and outputs its id", () => {
  const { job, steps } = parsedJob("start");
  expect(steps).toHaveLength(1);
  const [step = {}] = steps;
  expect(step["id"]).toBe("create");
  expect(step["uses"]).toBeUndefined();
  const run = String(step["run"]);
  // planning#217: the superseded runs are completed before the new one is created.
  const lines = run.split("\n").map((line) => line.trim());
  const list = lines.findIndex((line) => line.startsWith('IDS="$(gh api --paginate'));
  const create = lines.findIndex((line) => line.startsWith("gh api --method POST"));
  expect(list).toBe(0);
  expect(lines[list + 1]).toBe("for ID in $IDS; do");
  expect(create).toBeGreaterThan(list);
  expect(lines[list]).toContain("check_name=Reviewer%20record");
  expect(lines[list]).toContain(
    'select(.status == "in_progress" and .app.slug == "github-actions") | .id',
  );
  expect(lines[list + 2]).toContain('gh api --method PATCH "repos/$REPOSITORY/check-runs/$ID"');
  expect(lines[list + 2]).toContain("-f status=completed -f conclusion=cancelled");
  expect(lines[list + 2]).toContain("Superseded by a newer Reviewer record run");
  // The default shell is `bash -e`, which is what fails the step when the listing fails.
  expect(step["shell"]).toBeUndefined();
  expect(run).toContain('gh api --method POST "repos/$REPOSITORY/check-runs"');
  expect(run).toContain('-f name="Reviewer record"');
  expect(run).toContain("-f status=in_progress");
  // The new run itself is never created with a conclusion; only the superseded runs are completed.
  expect(lines[create]).not.toMatch(/conclusion|skipped|neutral/u);
  expect(run).not.toMatch(/skipped|neutral/u);
  expect(record(step["env"], "env")).toEqual({
    GH_TOKEN: "${{ github.token }}",
    REPOSITORY: "${{ github.repository }}",
    HEAD_SHA: "${{ github.event.pull_request.head.sha }}",
  });
  expect(job["outputs"]).toEqual({ id: "${{ steps.create.outputs.id }}" });
  expect(job["if"]).toBeUndefined();
  expect(job["needs"]).toBeUndefined();
  expect(step["if"]).toBeUndefined();
  expect(step["continue-on-error"]).toBeUndefined();
});

/** Runs start's script with `gh` stubbed as a shell function, under `sh -e` like the default step shell. */
function runStart(listing: "two in progress" | "none" | "fails") {
  const script = String(parsedJob("start").steps[0]?.["run"]);
  const stub = [
    'gh() { echo "gh $*" >&2',
    '  case "$*" in',
    '    *--paginate*) [ "$LISTING" = fails ] && return 1',
    '      [ "$LISTING" = none ] || { echo 11; echo 22; } ;;',
    "    *--method\\ POST*) echo id=33 ;;",
    "  esac",
    "}",
  ].join("\n");
  const dir = mkdtempSync(join(tmpdir(), "start-"));
  const output = join(dir, "output").replaceAll("\\", "/");
  const run = Bun.spawnSync(["sh", "-e", "-c", `${stub}\n${script}`], {
    env: {
      ...process.env,
      REPOSITORY: "o/r",
      HEAD_SHA: "abc",
      LISTING: listing,
      GITHUB_OUTPUT: output,
    },
  });
  // Each stderr line is a stubbed call; reduce it to the call kind and target.
  const calls = run.stderr
    .toString()
    .split("\n")
    .filter((line) => line !== "")
    .map((line) =>
      line
        .replace(/^gh api --paginate .*/u, "list")
        .replace(/^gh api --method PATCH repos\/o\/r\/check-runs\/(\d+) .*/u, "patch $1")
        .replace(/^gh api --method POST repos\/o\/r\/check-runs .*/u, "post"),
    );
  const written = existsSync(output) ? readFileSync(output, "utf8") : "";
  rmSync(dir, { recursive: true });
  return { exitCode: run.exitCode, calls, written };
}

test("planning#217 start lists, completes each in-progress run, then creates the new one", () => {
  expect(runStart("two in progress")).toEqual({
    exitCode: 0,
    calls: ["list", "patch 11", "patch 22", "post"],
    written: "id=33\n",
  });
  expect(runStart("none")).toEqual({ exitCode: 0, calls: ["list", "post"], written: "id=33\n" });
});

test("planning#217 start fails before it changes anything when the listing fails", () => {
  expect(runStart("fails")).toEqual({ exitCode: 1, calls: ["list"], written: "" });
});

test("planning#211 evaluate outputs the decision and the summary from the evaluator step", () => {
  const { job, steps } = parsed();
  expect(job["outputs"]).toEqual({
    decision: "${{ steps.check.outputs.decision }}",
    summary: "${{ steps.check.outputs.summary }}",
  });
  const check = steps.find((step) => step["run"] === "node scripts/ci/reviewer-record.ts");
  expect(check?.["id"]).toBe("check");
  expect(record(check?.["env"], "env")["CHECK_RUN_ID"]).toBeUndefined();
});

/** Runs finish's script with `gh` stubbed as a shell function; returns the arguments it was called with. */
function runFinish(decision: string, result: string): string {
  const script = String(parsedJob("finish").steps[0]?.["run"]);
  const run = Bun.spawnSync(["sh", "-c", `gh() { echo "$@"; }\n${script}`], {
    env: {
      ...process.env,
      REPOSITORY: "o/r",
      CHECK_RUN_ID: "9",
      EVALUATE_RESULT: result,
      DECISION: decision,
      SUMMARY: "fixed reason",
    },
  });
  expect(run.exitCode).toBe(0);
  return run.stdout.toString().trim();
}

test("planning#211 finish has one gh api step that always runs once start made a check run", () => {
  const { job, steps } = parsedJob("finish");
  expect(steps).toHaveLength(1);
  expect(steps[0]?.["uses"]).toBeUndefined();
  expect(String(steps[0]?.["run"])).toContain(
    'gh api --method PATCH "repos/$REPOSITORY/check-runs/$CHECK_RUN_ID"',
  );
  expect(job["needs"]).toEqual(["start", "evaluate"]);
  expect(job["if"]).toBe("${{ always() && needs.start.result == 'success' }}");
  expect(record(steps[0]?.["env"], "env")).toEqual({
    GH_TOKEN: "${{ github.token }}",
    REPOSITORY: "${{ github.repository }}",
    CHECK_RUN_ID: "${{ needs.start.outputs.id }}",
    EVALUATE_RESULT: "${{ needs.evaluate.result }}",
    DECISION: "${{ needs.evaluate.outputs.decision }}",
    SUMMARY: "${{ needs.evaluate.outputs.summary }}",
  });
});

test("planning#211 finish completes the check run from the decision", () => {
  expect(runFinish("pass", "success")).toContain("conclusion=success");
  expect(runFinish("pass", "success")).toContain("output[summary]=fixed reason");
  expect(runFinish("fail", "failure")).toContain("conclusion=failure");
  expect(runFinish("fail", "failure")).toContain("output[summary]=fixed reason");
  expect(runFinish("pending", "success")).toBe("");
  // A broken, cancelled or silent evaluator never leaves the run in progress and never passes.
  for (const [decision, result] of [
    ["", "failure"],
    ["", "cancelled"],
    ["", "success"],
    ["pending", "failure"],
    ["pass", "failure"],
    ["pass", "cancelled"],
  ] as const) {
    const out = runFinish(decision, result);
    expect(out).toContain("conclusion=failure");
    expect(out).toContain("output[summary]=The evaluator did not finish; read the Evaluate job.");
  }
});

test("METRO-36 the untrusted body reaches the script only through an environment variable", () => {
  const { steps } = parsed();
  const check = steps.find((step) => step["run"] === "node scripts/ci/reviewer-record.ts");
  expect(isRecord(check?.["env"]) ? check["env"]["PR_BODY"] : undefined).toBe(
    "${{ github.event.pull_request.body }}",
  );
  const runs = steps.flatMap((step) => (typeof step["run"] === "string" ? [step["run"]] : []));
  expect(runs.length).toBeGreaterThan(0);
  for (const run of runs) expect(run).not.toContain("${{");
  expect(text.match(/pull_request\.body/gu)).toHaveLength(2);
});

test("planning#226 the evaluator gets no label, title or author, so only the changed paths set the tier", () => {
  const { steps } = parsed();
  const check = steps.find((step) => step["run"] === "node scripts/ci/reviewer-record.ts");
  expect(new Set(Object.keys(isRecord(check?.["env"]) ? check["env"] : {}))).toEqual(
    new Set(["BASE_SHA", "GH_TOKEN", "HEAD_SHA", "PR_BODY", "PR_NUMBER", "REPOSITORY"]),
  );
  expect(text).not.toMatch(/labels|labeled|\.title|\.user\.login|github\.actor/u);
});

test("METRO-36 an oversized body fails with a clear message before the body is passed on", () => {
  const { steps } = parsed();
  const index = steps.findIndex(
    (step) => step["name"] === "Reject a body too large to pass safely",
  );
  const check = steps.findIndex((step) => step["run"] === "node scripts/ci/reviewer-record.ts");
  expect(index).toBeGreaterThan(-1);
  expect(index).toBeLessThan(check);
  const guard = steps[index] ?? {};
  expect(guard["env"]).toBeUndefined();
  expect(String(guard["run"])).toContain("$GITHUB_EVENT_PATH");
  expect(String(guard["run"])).toContain("32768");
  expect(String(guard["run"])).toContain("exit 1");
});

test("METRO-201 the data source check is a step before the reviewer check and takes no body or token", () => {
  const { steps } = parsed();
  const source = steps.findIndex((step) => step["run"] === "node scripts/ci/data-source.ts");
  const guard = steps.findIndex(
    (step) => step["name"] === "Reject a body too large to pass safely",
  );
  const check = steps.findIndex((step) => step["run"] === "node scripts/ci/reviewer-record.ts");
  expect(source).toBeGreaterThan(guard);
  expect(source).toBeLessThan(check);
  expect(steps[source]?.["env"]).toBeUndefined();
  expect(steps[source]?.["if"]).toBeUndefined();
});
