import { readFileSync } from "node:fs";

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
  // No job is named like the required check, or its own result would compete with the commit status; a skipped or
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
  expect(pr["branches"]).toEqual(["main"]);
});

test("METRO-36 it has its own per-pull-request concurrency group, not the Quality one", () => {
  const { doc } = parsed();
  expect(doc["concurrency"]).toEqual({
    group: "reviewer-record-${{ github.event.pull_request.number }}",
    // planning#217: every run posts its own result, so runs queue instead of cancelling.
    "cancel-in-progress": false,
  });
});

const STATUS_ENV = {
  GH_TOKEN: "${{ github.token }}",
  REPOSITORY: "${{ github.repository }}",
  HEAD_SHA: "${{ github.event.pull_request.head.sha }}",
  RUN_URL: "${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}",
};

test("planning#256 start has one gh api step that sets the Reviewer record commit status pending", () => {
  const { job, steps } = parsedJob("start");
  expect(steps).toHaveLength(1);
  const [step = {}] = steps;
  expect(step["uses"]).toBeUndefined();
  expect(String(step["run"]).trim()).toBe(
    'gh api --method POST "repos/$REPOSITORY/statuses/$HEAD_SHA" -f state=pending -f context="Reviewer record" -f "description=Waiting for the independent review record." -f "target_url=$RUN_URL"',
  );
  expect(record(step["env"], "env")).toEqual(STATUS_ENV);
  expect(job["permissions"]).toEqual({ statuses: "write" });
  expect(job["outputs"]).toBeUndefined();
  expect(job["if"]).toBeUndefined();
  expect(job["needs"]).toBeUndefined();
  expect(step["if"]).toBeUndefined();
  expect(step["continue-on-error"]).toBeUndefined();
});

test("planning#256 no job creates a check run: the required check is a commit status", () => {
  expect(text).not.toMatch(/check-runs|checks: write/u);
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

type FinishCase = readonly [decision: string, result: string, owner?: string];

const RUN_URL = "https://example.test/run/1";

/**
 * Runs finish's script once per case in one shell (each spawn is slow on Windows), with `gh` stubbed as a shell
 * function: a read returns the `target_url` of the newest status (`owner`, this run's by default), and a POST prints
 * its arguments. Returns, per case, what the script printed, one argument per line, without the -f flags.
 */
function runFinish(cases: readonly FinishCase[]): string[] {
  const script = String(parsedJob("finish").steps[0]?.["run"]);
  const runs = cases.map(
    ([decision, result, owner = RUN_URL]) =>
      `DECISION='${decision}' EVALUATE_RESULT='${result}' SUMMARY='fixed reason' OWNER_URL='${owner}'\n${script}\necho ---`,
  );
  const stub = `gh() { case "$2" in --method) printf '%s\\n' "$@" ;; *) echo "$OWNER_URL" ;; esac; }`;
  const run = Bun.spawnSync(["sh", "-c", [stub, ...runs].join("\n")], {
    env: {
      ...process.env,
      REPOSITORY: "o/r",
      HEAD_SHA: "abc",
      RUN_URL,
    },
  });
  expect(run.exitCode).toBe(0);
  const outputs = run.stdout.toString().split("---\n").slice(0, -1);
  expect(outputs).toHaveLength(cases.length);
  return outputs.map((output) =>
    output
      .split("\n")
      .filter((arg) => arg !== "-f")
      .join("\n"),
  );
}

test("planning#211 finish has one gh api step that always runs once start set the status pending", () => {
  const { job, steps } = parsedJob("finish");
  expect(steps).toHaveLength(1);
  expect(steps[0]?.["uses"]).toBeUndefined();
  expect(String(steps[0]?.["run"])).toContain(
    'gh api --method POST "repos/$REPOSITORY/statuses/$HEAD_SHA"',
  );
  expect(job["needs"]).toEqual(["start", "evaluate"]);
  expect(job["if"]).toBe("${{ always() && needs.start.result == 'success' }}");
  expect(job["permissions"]).toEqual({ statuses: "write" });
  expect(record(steps[0]?.["env"], "env")).toEqual({
    ...STATUS_ENV,
    EVALUATE_RESULT: "${{ needs.evaluate.result }}",
    DECISION: "${{ needs.evaluate.outputs.decision }}",
    SUMMARY: "${{ needs.evaluate.outputs.summary }}",
  });
});

test("planning#256 finish sets the status of the pull request head from the decision", () => {
  const [pass, fail, pending] = runFinish([
    ["pass", "success"],
    ["fail", "failure"],
    ["pending", "success"],
  ]);
  expect(pass).toBe(
    [
      "api",
      "--method",
      "POST",
      "repos/o/r/statuses/abc",
      "state=success",
      "context=Reviewer record",
      "description=fixed reason",
      `target_url=${RUN_URL}`,
      "",
    ].join("\n"),
  );
  expect(fail).toContain("state=failure\ncontext=Reviewer record\ndescription=fixed reason\n");
  // planning#248: a pending record posts pending, which blocks the merge without showing the pull request as failed.
  expect(pending).toContain("state=pending\ncontext=Reviewer record\ndescription=fixed reason\n");
});

test("planning#257 finish reads the target_url of the newest Reviewer record status that GitHub Actions set", () => {
  // The fake gh below answers any query, so the exact read is pinned here. jq is not a pinned mise tool, so no test
  // runs it. A `[-1]` (the oldest status), a missing context filter (another context's status) or a missing creator
  // filter (a status someone else set can make every finish skip) changes this string.
  const script = String(parsedJob("finish").steps[0]?.["run"]);
  expect(
    script
      .split("\n")
      .filter((line) => line.includes("OWNER_URL="))
      .map((line) => line.trim()),
  ).toEqual([
    `OWNER_URL="$(gh api "repos/$REPOSITORY/commits/$HEAD_SHA/statuses?per_page=100" --jq '[.[] | select(.context == "Reviewer record" and .creator.login == "github-actions[bot]")][0].target_url')"`,
  ]);
});

test("planning#256 finish posts nothing when a newer run owns the status", () => {
  const [newer, none] = runFinish([
    ["pass", "success", "https://example.test/run/2"],
    ["pass", "success", "null"],
  ]);
  expect(newer).toBe("A newer Reviewer record run owns the status; this run posts nothing.\n");
  expect(none).toBe(newer);
});

test("planning#256 a broken, cancelled or silent evaluator sets the status failed, never pending or passed", () => {
  const outputs = runFinish([
    ["", "failure"],
    ["", "cancelled"],
    ["", "success"],
    ["pending", "failure"],
    ["pass", "failure"],
    ["pass", "cancelled"],
  ]);
  for (const output of outputs)
    expect(output).toContain(
      "state=failure\ncontext=Reviewer record\ndescription=The evaluator did not finish; read the Evaluate job.\n",
    );
});

/**
 * Plays jobs in the given order against one fake commit, each timeline in the same shell, and returns the state of
 * the latest status after each timeline. A step is `start <run>` or `finish <run> <decision>`; each run has its own
 * RUN_URL, as each workflow run has its own id. The fake keeps the latest state and `target_url` in LATEST and
 * OWNER_URL (finish's own STATE must not clobber them) and answers a read with OWNER_URL.
 */
function playRuns(timelines: readonly (readonly string[])[]): string[] {
  const fake = [
    "gh() {",
    '  case "$2" in',
    '    --method) for arg in "$@"; do case "$arg" in state=*) LATEST="${arg#state=}" ;; target_url=*) OWNER_URL="${arg#target_url=}" ;; esac; done ;;',
    '    *) echo "$OWNER_URL" ;;',
    "  esac",
    "}",
  ].join("\n");
  const start = String(parsedJob("start").steps[0]?.["run"]);
  const finish = String(parsedJob("finish").steps[0]?.["run"]);
  const script = timelines.map((steps) =>
    [
      "LATEST=none OWNER_URL=none",
      ...steps.map((step) => {
        const [job, run = "", decision = "pass"] = step.split(" ");
        const url = `RUN_URL=https://example.test/run/${run}`;
        return job === "start"
          ? `${url}\n${start}`
          : `${url} DECISION=${decision} EVALUATE_RESULT=${decision === "fail" ? "failure" : "success"} SUMMARY=r\n${finish}`;
      }),
      'echo "$LATEST"',
    ].join("\n"),
  );
  const result = Bun.spawnSync(["sh", "-e", "-c", [fake, ...script].join("\n")], {
    env: { ...process.env, REPOSITORY: "o/r", HEAD_SHA: "abc" },
  });
  expect(result.exitCode).toBe(0);
  return result.stdout
    .toString()
    .split("\n")
    .filter((line) => !line.startsWith("A newer"))
    .filter((line) => line !== "");
}

test("planning#248 the PR #249 timeline: pending, pass, pending leaves the status pending", () => {
  expect(
    playRuns([
      ["start 1", "finish 1 pending", "start 2", "finish 2 pass", "start 3", "finish 3 pending"],
      ["start 1", "finish 1 pending", "start 2", "finish 2 pass"],
      ["start 1", "finish 1 pass", "start 2", "finish 2 fail"],
    ]),
  ).toEqual(["pending", "success", "failure"]);
});

test("planning#256 a re-run of an older run's finish never overwrites a newer run's status", () => {
  // Run 1's finish fails, the body is edited, run 2 posts its result, then someone re-runs run 1's failed jobs.
  expect(
    playRuns([
      ["start 1", "start 2", "finish 2 pending", "finish 1 pass"],
      ["start 1", "start 2", "finish 2 fail", "finish 1 pass"],
      // A re-run of the newest run's own finish still posts (the run id, and so RUN_URL, is stable across attempts).
      ["start 1", "finish 1 pending", "start 2", "finish 2 pending", "finish 2 pass"],
    ]),
  ).toEqual(["pending", "failure", "success"]);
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

test("planning#226 planning#286 the evaluator gets no label or title; the author only picks where a Renovate record is read", () => {
  const { steps } = parsed();
  const check = steps.find((step) => step["run"] === "node scripts/ci/reviewer-record.ts");
  expect(new Set(Object.keys(isRecord(check?.["env"]) ? check["env"] : {}))).toEqual(
    new Set([
      "BASE_SHA",
      "GH_TOKEN",
      "HEAD_SHA",
      "PR_AUTHOR",
      "PR_BODY",
      "PR_NUMBER",
      "REPOSITORY",
    ]),
  );
  expect(isRecord(check?.["env"]) ? check["env"]["PR_AUTHOR"] : undefined).toBe(
    "${{ github.event.pull_request.user.login }}",
  );
  expect(text.match(/\.user\.login/gu)).toHaveLength(1);
  expect(text).not.toMatch(/labels|labeled|\.title|github\.actor/u);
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
