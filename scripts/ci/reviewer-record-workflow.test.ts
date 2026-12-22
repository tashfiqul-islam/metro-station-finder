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

test("planning#322 it runs on pull_request, including body edits, and when a review is submitted", () => {
  const { doc } = parsed();
  const on = record(doc["on"], "on");
  expect(Object.keys(on)).toEqual(["pull_request", "pull_request_review"]);
  const pr = record(on["pull_request"], "on.pull_request");
  expect(pr["types"]).toEqual(["opened", "edited", "synchronize", "reopened"]);
  expect(pr["branches"]).toEqual(["main"]);
  expect(record(on["pull_request_review"], "on.pull_request_review")).toEqual({
    types: ["submitted"],
  });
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
  expect([job["if"], step["if"], step["continue-on-error"]]).toEqual([
    undefined,
    undefined,
    undefined,
  ]);
  // No job creates a check run: the required check is a commit status.
  expect(text).not.toMatch(/check-runs|checks: write/u);
});

/**
 * Plays jobs in the given order against one fake commit, each timeline in the same shell, and returns the arguments
 * (without -f) of the latest status POST after each timeline, `none` when nothing was posted. A step is `start <run>`
 * or `finish <run> <decision> [<evaluate result>]`; each run has its own RUN_URL, as each workflow run has its own id.
 * The fake gh answers a read with the `target_url` of the latest POST, which finish compares with its own RUN_URL.
 */
function playRuns(timelines: readonly (readonly string[])[]): string[] {
  const fake = [
    "gh() {",
    '  case "$2" in',
    '    --method) LATEST=""; for arg in "$@"; do case "$arg" in -f) ;; target_url=*) OWNER_URL="${arg#target_url=}"; LATEST="$LATEST|$arg" ;; *) LATEST="$LATEST|$arg" ;; esac; done ;;',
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
        const [job, run = "", decision = "", result = decision === "fail" ? "failure" : "success"] =
          step.split(" ");
        const url = `RUN_URL=https://example.test/run/${run}`;
        return job === "start"
          ? `${url}\n${start}`
          : `${url} DECISION='${decision}' EVALUATE_RESULT=${result} SUMMARY=r\n${finish}`;
      }),
      'echo "$LATEST"',
    ].join("\n"),
  );
  // The script goes on stdin: a long `-c` argument is cut short on Windows.
  const result = Bun.spawnSync(["sh", "-e", "-s"], {
    stdin: Buffer.from([fake, ...script, ""].join("\n")),
    env: { ...process.env, REPOSITORY: "o/r", HEAD_SHA: "abc" },
  });
  expect(result.exitCode).toBe(0);
  return result.stdout
    .toString()
    .split("\n")
    .filter((line) => line !== "" && !line.startsWith("A newer"));
}

const stateOf = (post: string) => /\|state=(\w+)\|/u.exec(post)?.[1] ?? post;

test("planning#211 finish has one gh api step that always runs once start set the status pending", () => {
  const { job, steps } = parsedJob("finish");
  expect(steps).toHaveLength(1);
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
  expect(playRuns([["start 1", "finish 1 pass"]])).toEqual([
    "|api|--method|POST|repos/o/r/statuses/abc|state=success|context=Reviewer record|description=r|target_url=https://example.test/run/1",
  ]);
  // planning#248: a pending record posts pending, which blocks the merge without showing the pull request as failed.
  expect(
    playRuns([
      ["start 1", "finish 1 fail"],
      ["start 1", "finish 1 pending"],
    ]).map(stateOf),
  ).toEqual(["failure", "pending"]);
});

test("planning#257 finish reads the target_url of the newest Reviewer record status that GitHub Actions set", () => {
  // The fake gh answers any query, so the exact read is pinned here. jq is not a pinned mise tool, so no test runs
  // it. A `[-1]` (the oldest status), a missing context filter (another context's status) or a missing creator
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

test("planning#256 a broken, cancelled or silent evaluator sets the status failed, never pending or passed", () => {
  const cases = [
    "'' failure",
    "'' cancelled",
    "'' success",
    "pending failure",
    "pass failure",
    "pass cancelled",
  ];
  for (const post of playRuns(cases.map((outcome) => ["start 1", `finish 1 ${outcome}`])))
    expect(post).toContain(
      "|state=failure|context=Reviewer record|description=The evaluator did not finish; read the Evaluate job.|",
    );
});

test("planning#248 planning#256 the PR #249 timeline ends pending, and an older run's finish never overwrites a newer run's status", () => {
  expect(
    playRuns([
      ["start 1", "finish 1 pending", "start 2", "finish 2 pass", "start 3", "finish 3 pending"],
      ["start 1", "finish 1 pending", "start 2", "finish 2 pass"],
      ["start 1", "finish 1 pass", "start 2", "finish 2 fail"],
      // Run 1's finish fails, the body is edited, run 2 posts its result, then someone re-runs run 1's failed jobs.
      ["start 1", "start 2", "finish 2 pending", "finish 1 pass"],
      ["start 1", "start 2", "finish 2 fail", "finish 1 pass"],
      // A re-run of the newest run's own finish still posts (the run id, and so RUN_URL, is stable across attempts).
      ["start 1", "finish 1 pending", "start 2", "finish 2 pending", "finish 2 pass"],
    ]).map(stateOf),
  ).toEqual(["pending", "success", "failure", "pending", "failure", "success"]);
  // A newer run owns the status, or none was set: finish posts nothing.
  expect(playRuns([["start 1", "start 2", "finish 1 pass"], ["finish 1 pass"]])).toEqual([
    "|api|--method|POST|repos/o/r/statuses/abc|state=pending|context=Reviewer record|description=Waiting for the independent review record.|target_url=https://example.test/run/2",
    "none",
  ]);
});
test("planning#211 planning#322 the evaluator outputs the decision and gets no label, title or body; the author only exempts Renovate", () => {
  const { job, steps } = parsed();
  expect(job["outputs"]).toEqual({
    decision: "${{ steps.check.outputs.decision }}",
    summary: "${{ steps.check.outputs.summary }}",
  });
  const runs = steps.flatMap((step) => (typeof step["run"] === "string" ? [step["run"]] : []));
  expect(runs.length).toBeGreaterThan(0);
  for (const run of runs) expect(run).not.toContain("${{");
  expect(text).not.toContain("pull_request.body");
  const check = steps.find((step) => step["run"] === "node scripts/ci/reviewer-record.ts");
  expect(check?.["id"]).toBe("check");
  const env = record(check?.["env"], "env");
  expect(new Set(Object.keys(env))).toEqual(
    new Set(["BASE_SHA", "GH_TOKEN", "HEAD_SHA", "PR_AUTHOR", "PR_NUMBER", "REPOSITORY"]),
  );
  expect(env["PR_AUTHOR"]).toBe("${{ github.event.pull_request.user.login }}");
  expect(text.match(/\.user\.login/gu)).toHaveLength(1);
  expect(text).not.toMatch(/labels|labeled|\.title|github\.actor/u);
});

test("METRO-201 the data source check is a step before the reviewer check and takes no body or token", () => {
  const { steps } = parsed();
  const source = steps.findIndex((step) => step["run"] === "node scripts/ci/data-source.ts");
  const check = steps.findIndex((step) => step["run"] === "node scripts/ci/reviewer-record.ts");
  expect(source).toBeGreaterThan(-1);
  expect(source).toBeLessThan(check);
  expect(steps[source]?.["env"]).toBeUndefined();
  expect(steps[source]?.["if"]).toBeUndefined();
});
