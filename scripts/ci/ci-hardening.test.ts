import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { isRecord } from "../lib/guards";
import {
  BOT_TERMS,
  botExclusionViolations,
  CHECKOUT_CREDENTIAL_ALLOWLIST,
  CHECKS_WRITE_ALLOWLIST,
  apiCheckRunViolations,
  checkoutCredentialViolations,
  checksWriteViolations,
  concurrencyViolations,
  credentialedCacheViolations,
  credentialedMiseRetryViolations,
  isCredentialed,
  matrixConditionViolations,
  permissionViolations,
  PULL_REQUEST_EVENT_TERM,
  SAME_REPOSITORY_TERM,
  secretViolations,
  skippableJobNameViolations,
  statusFinishViolations,
  toParsedWorkflow,
  uncredentialedMiseCacheViolations,
} from "./workflow-policy";

/** Parses every workflow file in a directory, so a new workflow is covered without a fixed list. */
function parseWorkflows(directory: string) {
  return readdirSync(directory)
    .filter((name) => /\.ya?ml$/u.test(name))
    .map((name) =>
      toParsedWorkflow(name, Bun.YAML.parse(readFileSync(join(directory, name), "utf8"))),
    );
}

/** Reads a local composite action the way the policy asks for it. */
function readAction(path: string): unknown {
  for (const name of ["action.yml", "action.yaml"]) {
    try {
      return Bun.YAML.parse(readFileSync(join(path, name), "utf8"));
    } catch {
      continue;
    }
  }
  return undefined;
}

const real = parseWorkflows(".github/workflows");

function find(file: string) {
  const workflow = real.find((candidate) => candidate.file === file);
  if (workflow === undefined) throw new Error(`No workflow ${file}`);
  return workflow;
}

/** Builds a one-job workflow from YAML text. `on` and `extra` are top-level blocks; `job` is the job body. */
function fixture(job: string, options: { on?: string; extra?: string } = {}) {
  const source = `name: Fixture
on:
${options.on ?? "  pull_request:\n"}${options.extra ?? ""}jobs:
  one:
    runs-on: ubuntu-24.04
${job}`;
  return toParsedWorkflow("fixture.yml", Bun.YAML.parse(source));
}

const CACHE_STEP = `    steps:
      - name: Cache
        uses: actions/cache@x
`;
const DEPLOY_STEP = `      - name: Deploy
        run: wrangler deploy
        env:
          CLOUDFLARE_API_TOKEN: \${{ secrets.CLOUDFLARE_API_TOKEN }}
`;
const PLAIN_JOB = `    steps:
      - name: Say
        run: echo ok
`;

test("METRO-47 every workflow in the directory is parsed, not a fixed list", () => {
  expect(real.length).toBeGreaterThanOrEqual(7);
  expect(real.map((workflow) => workflow.file)).toContain("quality.yml");
});

test("METRO-47 no job holding Cloudflare credentials restores a cache", () => {
  expect(credentialedCacheViolations(real, readAction)).toEqual([]);
});

test("METRO-47 the cache rule flags actions/cache, download-artifact and mise-action without cache: false", () => {
  const parsed = fixture(`${CACHE_STEP}      - name: Fetch
        uses: actions/download-artifact@x
      - name: Mise
        uses: jdx/mise-action@x
${DEPLOY_STEP}`);
  expect(credentialedCacheViolations([parsed])).toEqual([
    "fixture.yml job one step Cache: restores a cache",
    "fixture.yml job one step Fetch: downloads a shared artifact",
    "fixture.yml job one step Mise: mise-action without cache: false",
  ]);
});

test("METRO-47 every way a job can see a credential makes it credentialed", () => {
  for (const [job, options, expected] of [
    [CACHE_STEP, {}, false],
    [CACHE_STEP, { extra: 'env:\n  MISE_LOCKED: "1"\n' }, false],
    [CACHE_STEP, { extra: "env:\n  TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}\n" }, true],
    [`    env:\n      TOKEN: \${{ secrets.ANYTHING }}\n${CACHE_STEP}`, {}, true],
    [`    environment: production\n${CACHE_STEP}`, {}, true],
    [
      `${CACHE_STEP}      - name: Dump\n        run: echo\n        env:\n          ALL: \${{ toJSON(secrets) }}\n`,
      {},
      true,
    ],
    ["    uses: ./.github/workflows/deploy.yml\n    secrets: inherit\n", {}, true],
    ["    uses: ./.github/workflows/deploy.yml\n", {}, true],
    [CACHE_STEP, { on: "  workflow_call:\n" }, true],
    // planning#299: an OIDC token is a cloud credential once exchanged.
    [`    permissions:\n      id-token: write\n${CACHE_STEP}`, {}, true],
    [`    permissions:\n      id-token: none\n${CACHE_STEP}`, {}, false],
  ] as const) {
    const parsed = fixture(job, options);
    expect(isCredentialed(parsed, parsed.jobs["one"] ?? {}), job).toBe(expected);
  }
});

test("METRO-47 a local composite action is scanned for caches and must be readable", () => {
  const job = `    steps:
      - name: Setup
        uses: ./.github/actions/setup
`;
  const withCache = credentialedCacheViolations([fixture(job)], () => ({
    runs: {
      using: "composite",
      steps: [{ name: "Restore", uses: "actions/cache@x" }],
    },
  }));
  expect(withCache).toEqual([
    "fixture.yml job one step Setup (action ./.github/actions/setup) step Restore: restores a cache",
  ]);
  expect(credentialedCacheViolations([fixture(job)])).toEqual([
    "fixture.yml job one step Setup: local action ./.github/actions/setup cannot be read",
  ]);
});

function conditionWith(terms: readonly string[]): string {
  return `    if: \${{ ${terms.join(" && ")} }}\n${DEPLOY_JOB}`;
}
const DEPLOY_JOB = `    steps:
${DEPLOY_STEP}`;
const FULL_TERMS = [PULL_REQUEST_EVENT_TERM, SAME_REPOSITORY_TERM, ...BOT_TERMS];

test("METRO-47 every credentialed pull request job excludes every bot by actor, author and account type", () => {
  expect(botExclusionViolations(real)).toEqual([]);
});

test("METRO-47 the bot rule flags a missing account-type term, same-repository term or event term", () => {
  for (const missing of [
    "github.event.pull_request.user.type != 'Bot'",
    "github.event.sender.type != 'Bot'",
    SAME_REPOSITORY_TERM,
    PULL_REQUEST_EVENT_TERM,
  ]) {
    const parsed = fixture(conditionWith(FULL_TERMS.filter((term) => term !== missing)), {
      on: "  pull_request:\n  push:\n",
    });
    expect(botExclusionViolations([parsed])).toEqual([`fixture.yml job one: if lacks ${missing}`]);
  }
});

test("METRO-47 the bot rule rejects an OR that could bypass the terms", () => {
  const parsed = fixture(`    if: \${{ true || (${FULL_TERMS.join(" && ")}) }}\n${DEPLOY_JOB}`);
  expect(botExclusionViolations([parsed])).toEqual([
    "fixture.yml job one: if is missing or contains ||",
  ]);
  const none = fixture(DEPLOY_JOB);
  expect(botExclusionViolations([none])).toEqual([
    "fixture.yml job one: if is missing or contains ||",
  ]);
});

test("METRO-59 cancel-in-progress is only absent, false or the pull-request expression", () => {
  expect(concurrencyViolations(real)).toEqual([]);
});

test("METRO-59 each integration push gets its own concurrency group so no commit loses its verdict", () => {
  const concurrency = find("quality.yml").doc["concurrency"];
  const group = isRecord(concurrency) ? String(concurrency["group"]) : "";
  expect(group).toContain("github.sha");
  expect(group).toContain("github.event_name == 'pull_request'");
  expect(isRecord(concurrency) ? concurrency["cancel-in-progress"] : undefined).toBe(
    "${{ github.event_name == 'pull_request' }}",
  );
});

test("METRO-59 the rule flags an unconditional cancel and any cancel in credentialed work", () => {
  const unconditional = fixture(PLAIN_JOB, {
    extra: "concurrency:\n  group: g\n  cancel-in-progress: true\n",
  });
  expect(concurrencyViolations([unconditional])).toEqual([
    "fixture.yml workflow: cancel-in-progress is true",
  ]);
  const credentialed = fixture(DEPLOY_JOB, {
    on: "  workflow_dispatch:\n",
    extra:
      "concurrency:\n  group: g\n  cancel-in-progress: ${{ github.event_name == 'pull_request' }}\n",
  });
  expect(concurrencyViolations([credentialed])).toEqual([
    "fixture.yml workflow: credentialed work must never cancel in progress",
  ]);
});

test("METRO-59 a credentialed job's own group never cancels, even in a pull request workflow", () => {
  const parsed = fixture(`    concurrency:
      group: g
      cancel-in-progress: \${{ github.event_name == 'pull_request' }}
${DEPLOY_JOB}`);
  expect(concurrencyViolations([parsed])).toEqual([
    "fixture.yml job one: credentialed work must never cancel in progress",
  ]);
});

// METRO-99: the METRO-97 retry rule holds for every credentialed job that installs mise, in every workflow.
const RETRY_JOBS: readonly (readonly [string, string, number])[] = [
  ["quality.yml", "preview", 3],
  ["production-deploy.yml", "deploy", 3],
  ["preview-cleanup.yml", "cleanup", 2],
  ["cloudflare-token-check.yml", "check", 2],
  ["google-quota-drift.yml", "check", 2],
  ["tracker-sync.yml", "sync", 2],
  ["tracker-start.yml", "start", 2],
];

function miseOf(steps: Record<string, unknown>[]) {
  return steps.filter(
    (step) => typeof step["uses"] === "string" && step["uses"].startsWith("jdx/mise-action"),
  );
}

function stepList(workflow: ReturnType<typeof find>, id: string): Record<string, unknown>[] {
  const steps = workflow.jobs[id]?.["steps"];
  if (!Array.isArray(steps)) return [];
  return (steps as unknown[]).filter(isRecord);
}

/** Applies `change` to a deep copy of one real workflow and returns the retry violations of that copy. */
function mutated(file: string, id: string, change: (steps: Record<string, unknown>[]) => void) {
  const copy = structuredClone(find(file));
  const steps = stepList(copy, id);
  change(steps);
  const job = copy.jobs[id];
  if (job !== undefined) job["steps"] = steps;
  return credentialedMiseRetryViolations([copy]);
}

function pick(steps: Record<string, unknown>[], name: string): Record<string, unknown> {
  const step = steps.find((candidate) => candidate["name"] === name);
  if (step === undefined) throw new Error(name);
  return step;
}

test("METRO-99 every credentialed job that installs mise is found, retried, cache-free and SHA pinned", () => {
  const found: string[] = [];
  for (const workflow of real)
    for (const [id, job] of Object.entries(workflow.jobs))
      if (isCredentialed(workflow, job) && miseOf(stepList(workflow, id)).length > 0)
        found.push(`${workflow.file}/${id}`);
  const expected = RETRY_JOBS.map(([file, id]) => `${file}/${id}`);
  expect(found).toHaveLength(expected.length);
  expect(new Set(found)).toEqual(new Set(expected));
  expect(credentialedMiseRetryViolations(real)).toEqual([]);
  for (const [file, id, count] of RETRY_JOBS) {
    const attempts = miseOf(stepList(find(file), id));
    expect(attempts, `${file} ${id}`).toHaveLength(count);
    for (const step of attempts) {
      expect(String(step["uses"])).toMatch(/^jdx\/mise-action@[0-9a-f]{40}$/u);
      expect(step["timeout-minutes"]).toBe(4);
      expect(isRecord(step["with"]) ? step["with"]["cache"] : undefined).toBe(false);
    }
  }
});

test("METRO-99 each weakening of the chain is reported for every credentialed workflow", () => {
  const first = "Install pinned tools with mise";
  const second = "Install pinned tools with mise (second attempt)";
  const wait = "Wait before the second tool install";
  for (const [file, id, count] of RETRY_JOBS) {
    const at = `${file} job ${id} step `;
    const last = count === 3 ? "Install pinned tools with mise (third attempt)" : second;
    const gate = `${at}${second}: must run only when steps.mise1.outcome == 'failure'`;
    expect(
      mutated(file, id, (s) => delete pick(s, first)["continue-on-error"]),
      file,
    ).toEqual([`${at}${first}: an earlier attempt must set continue-on-error: true`]);
    expect(
      mutated(file, id, (s) => (pick(s, last)["continue-on-error"] = true)),
      file,
    ).toEqual([`${at}${last}: the last attempt must not continue on error`]);
    expect(
      mutated(file, id, (s) => delete pick(s, second)["timeout-minutes"]),
      file,
    ).toEqual([`${at}${second}: needs timeout-minutes between 1 and 5`]);
    expect(
      mutated(file, id, (s) => (pick(s, second)["if"] = "${{ always() }}")),
      file,
    ).toEqual([gate]);
    for (const extra of ["|| true", "&& always()"])
      expect(
        mutated(
          file,
          id,
          (s) => (pick(s, second)["if"] = `\${{ steps.mise1.outcome == 'failure' ${extra} }}`),
        ),
        file,
      ).toEqual([gate]);
    expect(
      mutated(file, id, (s) => (pick(s, wait)["run"] = "sleep 600")),
      file,
    ).toEqual([`${at}${second}: needs a "sleep N" step (N <= 120) directly before it`]);
    expect(
      mutated(file, id, (s) => (pick(s, first)["if"] = "${{ always() }}")),
      file,
    ).toEqual([`${file} job ${id}: the first mise attempt must not have an if`]);
    expect(
      mutated(file, id, (s) => (pick(s, second)["uses"] = "jdx/mise-action@v5")),
      file,
    ).toEqual([`${at}${second}: differs from the first attempt in uses or with`]);
    expect(
      mutated(file, id, (s) => {
        for (let i = s.length - 1; i >= 0; i--) {
          const name = String(s[i]?.["name"]);
          if (name.startsWith("Wait before") || name.includes("attempt)")) s.splice(i, 1);
        }
        delete pick(s, first)["continue-on-error"];
      }),
      file,
    ).toEqual([`${file} job ${id}: mise install has no retry attempt`]);
  }
});

test("METRO-99 each credentialed job's timeout-minutes covers its retry budget", () => {
  for (const [file, id, count] of RETRY_JOBS) {
    const limit = find(file).jobs[id]?.["timeout-minutes"];
    const chain = count * 4 * 60 + (count === 3 ? 90 : 30);
    expect(typeof limit === "number" && limit * 60 > chain + 180, `${file} ${id}`).toBe(true);
    for (const value of [Math.ceil((chain + 180) / 60) - 1, undefined]) {
      const copy = structuredClone(find(file));
      const target = copy.jobs[id] ?? {};
      if (value === undefined) delete target["timeout-minutes"];
      else target["timeout-minutes"] = value;
      expect(credentialedMiseRetryViolations([copy]), `${file} ${id} ${String(value)}`).toEqual([
        `${file} job ${id}: retry chain ${chain} s plus 180 s margin does not fit in timeout-minutes ${JSON.stringify(value) ?? "undefined"}`,
      ]);
    }
  }
});

// planning#205: no checkout in any job of any workflow keeps git credentials after the checkout.
const CHECKOUT_JOB = (withBlock: string) => `    steps:
      - name: Checkout
        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1
${withBlock}      - name: Say
        run: echo ok
`;

test("planning#205 every checkout in every workflow sets persist-credentials: false", () => {
  expect(checkoutCredentialViolations(real, readAction)).toEqual([]);
  const checkouts = real.flatMap((workflow) =>
    Object.keys(workflow.jobs).flatMap((id) =>
      stepList(workflow, id).filter((step) => String(step["uses"]).startsWith("actions/checkout@")),
    ),
  );
  // planning#222: 15 since the `security` job merged into `checks` (one checkout fewer).
  expect(checkouts.length).toBeGreaterThanOrEqual(15);
});

test("planning#205 only the boolean false passes: a string or an expression fails", () => {
  for (const value of ['"false"', "${{ 'false' }}", "true"]) {
    const parsed = fixture(
      CHECKOUT_JOB(`        with:\n          persist-credentials: ${value}\n`),
    );
    expect(checkoutCredentialViolations([parsed], readAction, {}), value).toHaveLength(1);
  }
  const without = fixture(CHECKOUT_JOB(""));
  expect(checkoutCredentialViolations([without], readAction, {})).toHaveLength(1);
  const fine = fixture(CHECKOUT_JOB("        with:\n          persist-credentials: false\n"));
  expect(checkoutCredentialViolations([fine], readAction, {})).toEqual([]);
});

test("planning#205 a named allowlist entry exempts one job and nothing else", () => {
  const parsed = fixture(CHECKOUT_JOB(""));
  expect(
    checkoutCredentialViolations([parsed], readAction, {
      "fixture.yml/one": "pushes a release tag",
    }),
  ).toEqual([]);
  expect(
    checkoutCredentialViolations([parsed], readAction, { "fixture.yml/other": "pushes" }),
  ).toHaveLength(1);
  expect(CHECKOUT_CREDENTIAL_ALLOWLIST).toEqual({});
});

const compositeCheckout = (inputs?: Record<string, unknown>) => () => ({
  runs: {
    using: "composite",
    steps: [
      {
        name: "Fetch",
        uses: "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1",
        ...(inputs === undefined ? {} : { with: inputs }),
      },
    ],
  },
});

test("planning#205 a local composite action's checkout must set persist-credentials: false", () => {
  const job = `    steps:
      - name: Setup
        uses: ./.github/actions/setup
`;
  const where = "fixture.yml job one step Setup (action ./.github/actions/setup) step Fetch";
  const message = `${where}: actions/checkout must set persist-credentials: false`;
  expect(checkoutCredentialViolations([fixture(job)], compositeCheckout(), {})).toEqual([message]);
  expect(
    checkoutCredentialViolations(
      [fixture(job)],
      compositeCheckout({ "persist-credentials": false }),
      {},
    ),
  ).toEqual([]);
  expect(checkoutCredentialViolations([fixture(job)], () => null, {})).toEqual([
    "fixture.yml job one step Setup: local action ./.github/actions/setup cannot be read",
  ]);
});

test("planning#205 the action name is matched in any letter case", () => {
  const parsed = fixture(`    steps:
      - name: Checkout
        uses: Actions/Checkout@3d3c42e5aac5ba805825da76410c181273ba90b1
`);
  expect(checkoutCredentialViolations([parsed], readAction, {})).toEqual([
    "fixture.yml job one step Checkout: actions/checkout must set persist-credentials: false",
  ]);
});

function reviewerMutated(change: (copy: ReturnType<typeof find>) => void) {
  const copy = structuredClone(real);
  const target = copy.find((workflow) => workflow.file === "reviewer-record.yml");
  if (target === undefined) throw new Error("No reviewer-record.yml");
  change(target);
  return checksWriteViolations(copy);
}

test("planning#211 only the start and finish jobs of reviewer-record.yml hold checks or statuses: write, with run steps that call gh api", () => {
  expect(checksWriteViolations(real)).toEqual([]);
  expect(CHECKS_WRITE_ALLOWLIST).toEqual([
    "reviewer-record.yml/start",
    "reviewer-record.yml/finish",
  ]);
  const holders = real.flatMap((workflow) =>
    Object.entries(workflow.jobs).flatMap(([id, job]) =>
      isRecord(job["permissions"]) &&
      (job["permissions"]["checks"] === "write" || job["permissions"]["statuses"] === "write")
        ? [`${workflow.file}/${id}`]
        : [],
    ),
  );
  expect(holders).toEqual([...CHECKS_WRITE_ALLOWLIST]);
});

test("planning#211 checks or statuses: write anywhere else fails the policy", () => {
  for (const scope of ["checks", "statuses"]) {
    expect(
      reviewerMutated((workflow) => {
        workflow.jobs["evaluate"] = {
          ...workflow.jobs["evaluate"],
          permissions: { [scope]: "write" },
        };
      }),
    ).toEqual([
      "reviewer-record.yml/evaluate: only reviewer-record.yml/start and reviewer-record.yml/finish may hold checks or statuses: write",
    ]);
    expect(
      reviewerMutated((workflow) => {
        workflow.doc["permissions"] = { [scope]: "write" };
      }),
    ).toEqual(["reviewer-record.yml: the workflow level grants checks or statuses: write"]);
  }
  expect(
    reviewerMutated((workflow) => {
      workflow.jobs["evaluate"] = { ...workflow.jobs["evaluate"], permissions: "write-all" };
    }),
  ).toHaveLength(1);
  const other = structuredClone(real);
  const quality = other.find((workflow) => workflow.file === "quality.yml");
  const first = Object.keys(quality?.jobs ?? {})[0] ?? "";
  if (quality === undefined) throw new Error("No quality.yml");
  quality.jobs[first] = { ...quality.jobs[first], permissions: { statuses: "write" } };
  expect(checksWriteViolations(other).map((line) => line.split(":")[0])).toEqual([
    `quality.yml/${first}`,
  ]);
  // The allowlist names the file: a copy under another name holds nothing.
  const renamed = structuredClone(real);
  for (const workflow of renamed) workflow.file = `x-${workflow.file}`;
  expect(checksWriteViolations(renamed).map((line) => line.split(":")[0])).toEqual([
    "x-reviewer-record.yml/start",
    "x-reviewer-record.yml/finish",
  ]);
});

test("planning#211 a uses step, a checkout, a non-gh step or a reusable workflow in start or finish fails the policy", () => {
  for (const id of ["start", "finish"]) {
    for (const step of [
      { name: "Action", uses: "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1" },
      { name: "Script", run: "echo hello" },
      { name: "Both", uses: "someone/else@v1", run: "gh api x" },
    ]) {
      const found = reviewerMutated((workflow) => {
        const job = workflow.jobs[id];
        if (job === undefined || !Array.isArray(job["steps"])) throw new Error(id);
        job["steps"] = [...(job["steps"] as unknown[]), step];
      });
      expect(found.map((line) => line.split(": ")[0])).toEqual([
        `reviewer-record.yml/${id} step ${step.name}`,
      ]);
    }
    expect(
      reviewerMutated((workflow) => {
        const job = workflow.jobs[id];
        if (job === undefined) throw new Error(id);
        job["uses"] = "./.github/workflows/other.yml";
      }),
    ).toEqual([`reviewer-record.yml/${id}: must not call a reusable workflow`]);
    expect(
      reviewerMutated((workflow) => {
        const job = workflow.jobs[id];
        if (job === undefined) throw new Error(id);
        job["steps"] = [];
      }),
    ).toEqual([`reviewer-record.yml/${id}: has no steps`]);
  }
});

/** statusFinishViolations after one change to reviewer-record.yml's finish job. */
function finishMutated(
  change: (finish: Record<string, unknown>, step: Record<string, unknown>) => void,
) {
  const copy = structuredClone(real);
  const target = copy.find((workflow) => workflow.file === "reviewer-record.yml");
  const finish = target?.jobs["finish"];
  const steps = finish?.["steps"];
  if (finish === undefined || !Array.isArray(steps) || !isRecord(steps[0]))
    throw new Error("No finish step");
  change(finish, steps[0]);
  return statusFinishViolations(copy);
}

test("planning#248 the job that sets a status pending has a finisher that sets that status on every path", () => {
  expect(statusFinishViolations(real)).toEqual([]);
  expect(
    finishMutated((finish) => {
      finish["if"] = "${{ needs.start.result == 'success' }}";
    }),
  ).toEqual([
    "reviewer-record.yml/finish: must run if: ${{ always() && needs.start.result == 'success' }}",
  ]);
  // The planning#248 cause: a pending decision exited before the update and left the earlier state standing.
  expect(
    finishMutated((_, step) => {
      step["run"] = `if [ "$DECISION" = pending ]; then exit 0; fi\n${String(step["run"])}`;
    }),
  ).toEqual(["reviewer-record.yml/finish: must not exit before it sets the status"]);
  expect(
    finishMutated((_, step) => {
      step["env"] = {
        ...(isRecord(step["env"]) ? step["env"] : {}),
        HEAD_SHA: "${{ github.sha }}",
      };
    }),
  ).toEqual([
    "reviewer-record.yml/finish: must have one step with HEAD_SHA from ${{ github.event.pull_request.head.sha }} and RUN_URL from ${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}",
  ]);
  expect(
    finishMutated((_, step) => {
      step["run"] = String(step["run"]).replace('-f state="$STATE"', "-f state=pending");
    }),
  ).toEqual([
    // A finisher that posts pending is itself a pending setter with no finisher.
    "reviewer-record.yml/finish: must POST statuses/$HEAD_SHA with the decided state and target_url",
    "reviewer-record.yml/finish: no job sets the status it sets pending",
  ]);
  expect(
    finishMutated((finish) => {
      finish["needs"] = ["evaluate"];
    }),
  ).toEqual(["reviewer-record.yml/start: no job sets the status it sets pending"]);
});

test("planning#256 the finisher posts only while its own run owns the status, and start stamps the run URL", () => {
  const guard = 'if [ "$OWNER_URL" = "$RUN_URL" ]; then';
  const unguarded =
    "reviewer-record.yml/finish: must read the newest status and POST only inside " + guard;
  // I1: without the owner check a re-run of an older run's finish overwrites a newer result.
  expect(
    finishMutated((_, step) => {
      step["run"] = String(step["run"]).replace(guard, "if true; then");
    }),
  ).toEqual([unguarded]);
  expect(
    finishMutated((_, step) => {
      step["run"] = String(step["run"]).replace(
        "commits/$HEAD_SHA/statuses",
        "commits/$HEAD_SHA/x",
      );
    }),
  ).toEqual([unguarded]);
  expect(
    finishMutated((_, step) => {
      step["run"] = String(step["run"]).replace(' -f "target_url=$RUN_URL"', "");
    }),
  ).toEqual([
    "reviewer-record.yml/finish: must POST statuses/$HEAD_SHA with the decided state and target_url",
  ]);
  const copy = structuredClone(real);
  const steps = copy.find((workflow) => workflow.file === "reviewer-record.yml")?.jobs["start"]?.[
    "steps"
  ];
  if (!Array.isArray(steps) || !isRecord(steps[0])) throw new Error("start has no step");
  steps[0]["run"] = String(steps[0]["run"]).replace(' -f "target_url=$RUN_URL"', "");
  expect(statusFinishViolations(copy)).toEqual([
    "reviewer-record.yml/start: must set target_url to RUN_URL, ${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}",
  ]);
});

test("planning#256 no workflow creates or updates a check run through the API", () => {
  expect(apiCheckRunViolations(real)).toEqual([]);
  for (const run of [
    'gh api --method POST "repos/$REPOSITORY/check-runs" -f name=x',
    'gh api --method PATCH "repos/$REPOSITORY/check-runs/$ID" -f status=completed',
    "gh api -X POST repos/o/r/check-runs -f name=x",
    "gh api -Xpatch repos/o/r/check-runs/1",
    "gh api --method=post repos/o/r/check-runs",
    "gh api --method Put repos/o/r/check-runs/1",
    // gh sends POST when a call adds request fields and names no method.
    "gh api repos/o/r/check-runs -f name=x",
    "gh api repos/o/r/check-runs -F head_sha=abc",
    "gh api repos/o/r/check-runs --field name=x",
    "gh api repos/o/r/check-runs --raw-field=name=x",
    "gh api repos/o/r/check-runs --input body.json",
    "echo start\ngh api repos/o/r/check-runs \\\n  -f name=x",
  ]) {
    const copy = structuredClone(real);
    const target = copy.find((workflow) => workflow.file === "reviewer-record.yml");
    const steps = target?.jobs["start"]?.["steps"];
    if (!Array.isArray(steps) || !isRecord(steps[0])) throw new Error("start has no step");
    steps[0]["run"] = run;
    expect(apiCheckRunViolations(copy)).toEqual([
      "reviewer-record.yml/start step Set the Reviewer record status pending: must not create or update a check run through the API",
    ]);
  }
  // Reading check runs stays allowed.
  const reader = structuredClone(real);
  const steps = reader.find((workflow) => workflow.file === "reviewer-record.yml")?.jobs["start"]?.[
    "steps"
  ];
  if (!Array.isArray(steps) || !isRecord(steps[0])) throw new Error("start has no step");
  for (const run of [
    'gh api "repos/$REPOSITORY/commits/$HEAD_SHA/check-runs"',
    "gh api --method GET repos/o/r/check-runs -f check_name=x",
    "gh api --paginate repos/o/r/commits/abc/check-runs --jq '.check_runs[].id'",
    // planning#257: only a separate, upper-case -X names a method; `-x` inside a filter or URL is not one.
    "gh api repos/o/r/commits/abc/check-runs --jq '.check_runs[] | select(.name == \"lint-xyz\")'",
    "gh api repos/o/r/commits/abc/check-runs-xyz",
    "gh api -xPOST repos/o/r/commits/abc/check-runs",
  ]) {
    steps[0]["run"] = run;
    expect(apiCheckRunViolations(reader)).toEqual([]);
  }
});

/** Policy violations after replacing the run text of the start job's only step. */
function startRunMutated(run: string) {
  return reviewerMutated((workflow) => {
    const steps = workflow.jobs["start"]?.["steps"];
    if (!Array.isArray(steps) || !isRecord(steps[0])) throw new Error("start has no step");
    steps[0]["run"] = run;
  });
}

test("planning#217 the start step holds only gh api calls: any other command in it fails the policy", () => {
  const post = 'gh api --method POST "repos/$REPOSITORY/statuses/$HEAD_SHA" -f state=pending';
  const loop =
    'IDS="$(gh api --paginate "repos/$REPOSITORY/x" --jq \'.a[] | .id\')"\nfor ID in $IDS; do\n  gh api --method PATCH "repos/$REPOSITORY/check-runs/$ID" -f status=completed\ndone';
  // Several gh api calls, a listing assigned on its own line, a loop over it and an output redirect are the allowed shapes.
  expect(startRunMutated(`${loop}\n${post} >> "$GITHUB_OUTPUT"`)).toEqual([]);
  for (const bad of [
    "echo hello",
    `${post}; curl https://example.test`,
    `${post} && curl https://example.test`,
    `${post} || curl https://example.test`,
    `${post} & curl https://example.test`,
    `${post} | sh`,
    `${post} > /tmp/x`,
    `${post} >> "$GITHUB_OUTPUT" >> /tmp/x`,
    `${post} $(curl https://example.test)`,
    `${post} "$(curl https://example.test)"`,
    `${post} \`curl https://example.test\``,
    `${post} -f "a=\\"b"`,
    `${post} -f "a=b\n  c"`,
    `${post} -f 'a=b'c'`,
    `${post} -f "output[summary]=\${{ github.event.pull_request.body }}"`,
    // The listing must stay its own assignment: in a for word list a failed listing would be hidden.
    "for ID in $(gh api x); do\n  gh api x\ndone",
    'IDS="$(curl https://example.test)"\nfor ID in $IDS; do\n  gh api x\ndone',
    'IDS="$(gh api x; curl https://example.test)"',
    "IDS=$(gh api x)",
    'IDS="$(gh api x)" "',
    "for ID in $IDS $OTHER; do",
    `${loop}\nbash -c "gh api x"`,
    "if true; then gh api x; fi",
  ])
    expect(startRunMutated(`${post}\n${bad}`).length).toBeGreaterThan(0);
});

// planning#214: secrets and github.token are read only by the listed steps, and each job has only its listed environment.
test("planning#214 every secret read in every workflow is a listed step reading a listed name", () => {
  expect(secretViolations(real, readAction)).toEqual([]);
});

/** Secret violations of a deep copy of one real workflow after `change`. */
function secretMutated(file: string, change: (workflow: ReturnType<typeof find>) => void) {
  const copy = structuredClone(find(file));
  change(copy);
  return secretViolations([copy], readAction);
}

/** The build step of a workflow's `build` job. */
function build(workflow: ReturnType<typeof find>): Record<string, unknown> {
  return pick(stepList(workflow, "build"), "Build the application");
}

/** Permission violations of a deep copy of one real workflow after `change`. */
function permissionMutated(file: string, change: (workflow: ReturnType<typeof find>) => void) {
  const copy = structuredClone(find(file));
  change(copy);
  return permissionViolations([copy]);
}

test("planning#214 a secret in an unlisted step, run, if, job or workflow env, or a dynamic read fails", () => {
  const token = "${{ secrets.CLOUDFLARE_API_TOKEN }}";
  expect(
    secretMutated("quality.yml", (workflow) => (build(workflow)["env"] = { TOKEN: token })),
  ).toEqual(["quality.yml/build/Build the application: may not read CLOUDFLARE_API_TOKEN"]);
  expect(
    secretMutated("quality.yml", (workflow) => (build(workflow)["run"] = `echo ${token}`)),
  ).toEqual([
    "quality.yml/build/Build the application: reads a secret outside env or with",
    "quality.yml/build/Build the application: may not read CLOUDFLARE_API_TOKEN",
  ]);
  expect(
    secretMutated(
      "quality.yml",
      (workflow) => (build(workflow)["env"] = { ALL: "${{ toJSON(secrets) }}" }),
    ),
  ).toEqual(["quality.yml/build/Build the application: may not read secrets"]);
  expect(
    secretMutated("quality.yml", (workflow) => {
      const step = pick(stepList(workflow, "preview"), "Build the preview environment");
      step["env"] = { ...(isRecord(step["env"]) ? step["env"] : {}), TOKEN: token };
    }),
  ).toEqual([
    "quality.yml/preview/Build the preview environment: may not read CLOUDFLARE_API_TOKEN",
  ]);
  expect(
    secretMutated("quality.yml", (workflow) => {
      const job = workflow.jobs["preview"] ?? {};
      job["env"] = { TOKEN: token };
    }),
  ).toEqual(["quality.yml/preview: reads a secret at job level"]);
  expect(
    secretMutated("quality.yml", (workflow) => (workflow.doc["env"] = { TOKEN: token })),
  ).toEqual(["quality.yml: reads a secret at workflow level"]);
  expect(
    secretMutated("quality.yml", (workflow) => {
      const job = workflow.jobs["checks"] ?? {};
      job["secrets"] = "inherit";
    }),
  ).toEqual(["quality.yml/checks: reads a secret at job level"]);
  expect(
    secretMutated("reviewer-record.yml", (workflow) => {
      const step = stepList(workflow, "evaluate")[0] ?? {};
      step["with"] = {
        ...(isRecord(step["with"]) ? step["with"] : {}),
        token: "${{ github.token }}",
      };
    }),
  ).toEqual(["reviewer-record.yml/evaluate/Check out the repository: may not read github.token"]);
});

/** A composite action whose one step reads `github.token`. */
const tokenAction = () => ({
  runs: {
    using: "composite",
    steps: [{ name: "Use", run: "x", env: { T: "${{ github.token }}" } }],
  },
});

test("planning#214 format(), bracket access and a composite action cannot hide a secret read", () => {
  for (const [value, name] of [
    ["${{ format('{0}', secrets.CLOUDFLARE_API_TOKEN) }}", "CLOUDFLARE_API_TOKEN"],
    ["${{ secrets['CLOUDFLARE_API_TOKEN'] }}", "CLOUDFLARE_API_TOKEN"],
    ["${{ github['token'] }}", "github.token"],
    ["${{ format('{0}', github.token) }}", "github.token"],
  ] as const)
    expect(
      secretMutated("quality.yml", (workflow) => (build(workflow)["env"] = { VALUE: value })),
      value,
    ).toEqual([`quality.yml/build/Build the application: may not read ${name}`]);
  const job = `    steps:
      - name: Setup
        uses: ./.github/actions/setup
`;
  expect(secretViolations([fixture(job)], tokenAction, {}, {})).toEqual([
    "fixture.yml/one step Setup (action ./.github/actions/setup) step Use: a local action reads a secret",
  ]);
  expect(secretViolations([fixture(job)], () => null, {}, {})).toEqual([
    "fixture.yml/one step Setup: local action ./.github/actions/setup cannot be read",
  ]);
});

test("planning#214 the scan fails closed: case, whole-context reads and string literals cannot hide a read", () => {
  for (const [value, read] of [
    ["${{ SECRETS.X }}", "X"],
    ["${{ toJSON(SECRETS) }}", "secrets"],
    ["${{ GITHUB.TOKEN }}", "github.token"],
    ["${{ toJSON(github) }}", "github.token"],
    ["${{ github }}", "github.token"],
    ["${{ format('}}', secrets.X) }}", "X"],
    ['${{ secrets["X"] }}', "secrets"],
  ] as const)
    expect(
      secretMutated("quality.yml", (workflow) => (build(workflow)["env"] = { VALUE: value })),
      value,
    ).toEqual([`quality.yml/build/Build the application: may not read ${read}`]);
  // Plain github properties are not reads.
  expect(
    secretMutated(
      "quality.yml",
      (workflow) =>
        (build(workflow)["env"] = { SHA: "${{ github.sha }}", REF: "${{ github.event.ref }}" }),
    ),
  ).toEqual([]);
});

test("planning#214 a listed step that stops reading one of its names is stale", () => {
  expect(
    secretViolations(
      [
        fixture(
          "    steps:\n      - name: Read\n        run: echo\n        env:\n          A: ${{ secrets.A }}\n",
        ),
      ],
      readAction,
      { "fixture.yml/one/Read": ["A", "B"] },
      {},
    ),
  ).toEqual(["fixture.yml/one/Read: no longer reads B"]);
});

/** Two local actions that call each other; the second reads `github.token` in a step and secrets in an input default. */
function cyclicAction(path: string): unknown {
  if (path === "./a")
    return { runs: { using: "composite", steps: [{ name: "Call b", uses: "./b" }] } };
  return {
    inputs: { token: { default: "${{ secrets.X }}" } },
    runs: {
      using: "composite",
      steps: [
        { name: "Use", run: "x", env: { T: "${{ github.token }}" } },
        { name: "Call a", uses: "./a" },
      ],
    },
  };
}

test("planning#214 nested composite actions are scanned, input defaults included, and a cycle ends", () => {
  const job = "    steps:\n      - name: Setup\n        uses: ./a\n";
  const b = "fixture.yml/one step Setup (action ./a) step Call b (action ./b)";
  expect(secretViolations([fixture(job)], cyclicAction, {}, {})).toEqual([
    `${b}: an input default reads a secret`,
    `${b} step Use: a local action reads a secret`,
  ]);
});

test("planning#214 a reading step needs a unique name, and a stale SECRET_STEPS entry fails", () => {
  const reads = `    steps:
      - run: echo
        env:
          T: \${{ secrets.X }}
      - name: Twice
        run: echo
        env:
          T: \${{ secrets.X }}
      - name: Twice
        run: echo
        env:
          T: \${{ secrets.X }}
`;
  expect(
    secretViolations([fixture(reads)], readAction, { "fixture.yml/one/Twice": ["X"] }, {}),
  ).toEqual([
    "fixture.yml/one: a step that reads a secret has no name",
    "fixture.yml/one/undefined: may not read X",
    "fixture.yml/one/Twice: two steps that read a secret share this name",
  ]);
  expect(
    secretMutated("quality.yml", (workflow) => {
      const step = pick(stepList(workflow, "preview"), "Count deployments");
      delete step["env"];
    }),
  ).toEqual([
    "quality.yml/preview/Count deployments: listed in SECRET_STEPS but no such step reads a secret",
  ]);
});

test("planning#214 a job may use only its listed GitHub environment", () => {
  expect(
    secretMutated("quality.yml", (workflow) => {
      const job = workflow.jobs["checks"] ?? {};
      job["environment"] = "production";
    }),
  ).toEqual(["quality.yml/checks: environment production is not undefined"]);
  expect(
    secretMutated("quality.yml", (workflow) => {
      const job = workflow.jobs["preview"] ?? {};
      job["environment"] = { name: "production" };
    }),
  ).toEqual(["quality.yml/preview: environment production is not preview"]);
});

test("planning#214 workflow permissions are {} and only listed jobs hold a write scope", () => {
  expect(permissionViolations(real)).toEqual([]);
  expect(
    permissionMutated("production-deploy.yml", (workflow) => {
      const job = workflow.jobs["deploy"] ?? {};
      job["permissions"] = { contents: "write" };
    }),
  ).toEqual(["production-deploy.yml/deploy: contents: write is not allowed"]);
  expect(
    permissionMutated("codeql.yml", (workflow) => {
      const job = workflow.jobs["analyze"] ?? {};
      job["permissions"] = { contents: "read", "security-events": "write", actions: "write" };
    }),
  ).toEqual(["codeql.yml/analyze: actions: write is not allowed"]);
  expect(
    permissionMutated("uptime-probe.yml", (workflow) => {
      const job = workflow.jobs["probe"] ?? {};
      job["permissions"] = "write-all";
    }),
  ).toEqual(["uptime-probe.yml/probe: permissions must be a mapping"]);
  expect(
    permissionMutated(
      "uptime-probe.yml",
      (workflow) => (workflow.doc["permissions"] = { contents: "read" }),
    ),
  ).toEqual(["uptime-probe.yml: workflow permissions must be {}"]);
  // Read scopes are listed per job too: the deploy and token-check jobs may not read pull requests or issues.
  for (const [file, id] of [
    ["production-deploy.yml", "deploy"],
    ["cloudflare-token-check.yml", "check"],
  ] as const)
    for (const scope of ["pull-requests", "issues"])
      expect(
        permissionMutated(file, (workflow) => {
          const job = workflow.jobs[id] ?? {};
          job["permissions"] = { contents: "read", [scope]: "read" };
        }),
      ).toEqual([`${file}/${id}: ${scope}: read is not allowed`]);
  // planning#299: only the quota drift check may mint an OIDC token.
  expect(
    permissionMutated("uptime-probe.yml", (workflow) => {
      const job = workflow.jobs["probe"] ?? {};
      job["permissions"] = { contents: "read", "id-token": "write" };
    }),
  ).toEqual(["uptime-probe.yml/probe: id-token: write is not allowed"]);
});

test("METRO-97 every uncredentialed job in every workflow keeps mise-action's cache on", () => {
  expect(uncredentialedMiseCacheViolations(real)).toEqual([]);
  const copy = structuredClone(find("uptime-probe.yml"));
  const mise = stepList(copy, "probe").find((step) =>
    String(step["uses"]).startsWith("jdx/mise-action@"),
  );
  if (mise === undefined) throw new Error("no mise step");
  for (const cache of [false, "false"]) {
    mise["with"] = { ...(isRecord(mise["with"]) ? mise["with"] : {}), cache };
    expect(uncredentialedMiseCacheViolations([copy]), String(cache)).toHaveLength(1);
  }
});

const SHARD_MATRIX = `    strategy:
      matrix:
        shard: ["1/3", "2/3", "3/3"]
`;

/** A one-step job on the three-shard matrix whose step `if` is `condition`. */
function shardStep(condition: string, head = SHARD_MATRIX) {
  return fixture(`${head}    steps:
      - name: Once
        if: \${{ ${condition} }}
        run: echo ok
`);
}

/** A shard-matrix job whose `name`, `if` and `needs` lines are `head`. */
function named(head: string) {
  return fixture(`${head}${SHARD_MATRIX}${PLAIN_JOB}`);
}

const SKIPPABLE_NAME =
  "fixture.yml job one: a job with an if or needs has an expression in its name";

test("planning#292 no job that an if or needs can skip has an expression in its name", () => {
  expect(skippableJobNameViolations(real)).toEqual([]);
  // The required check `Analyze (${{ matrix.language }})` passes only because its job has neither.
  const analyze = find("codeql.yml").jobs["analyze"];
  expect(analyze?.["name"]).toBe("Analyze (${{ matrix.language }})");
  expect([analyze?.["if"], analyze?.["needs"]]).toEqual([undefined, undefined]);
});

test("planning#292 a templated name fails on a job with an if or needs; a static one, or one on a job with neither, passes", () => {
  expect(
    skippableJobNameViolations([
      named(`    name: Smoke \${{ matrix.shard }}
    if: \${{ github.event_name == 'push' }}
`),
    ]),
  ).toEqual([SKIPPABLE_NAME]);
  expect(
    skippableJobNameViolations([
      named(`    name: Smoke \${{ matrix.shard }}
    needs: [changes]
`),
    ]),
  ).toEqual([SKIPPABLE_NAME]);
  expect(
    skippableJobNameViolations([
      named(`    name: Smoke
    if: \${{ github.event_name == 'push' }}
`),
    ]),
  ).toEqual([]);
  expect(skippableJobNameViolations([named(`    name: Smoke \${{ matrix.shard }}\n`)])).toEqual([]);
});

test("planning#246 every matrix condition in every workflow names a value its job's matrix has", () => {
  expect(matrixConditionViolations(real)).toEqual([]);
});

test("planning#246 a step condition on a shard the matrix lacks fails; one it has passes", () => {
  expect(matrixConditionViolations([shardStep("matrix.shard == '1/4'")])).toEqual([
    "fixture.yml job one step Once: matrix.shard == '1/4' names a value the job's matrix does not have",
  ]);
  expect(matrixConditionViolations([shardStep("matrix.shard == '1/3'")])).toEqual([]);
  expect(matrixConditionViolations([shardStep("!cancelled() && matrix.shard == '3/3'")])).toEqual(
    [],
  );
});

test("planning#246 the reversed order, a job if, an include key, a number and a missing or dynamic matrix are covered", () => {
  expect(matrixConditionViolations([shardStep("'1/4' == matrix.shard")])).toHaveLength(1);
  expect(matrixConditionViolations([shardStep("matrix.os == 'linux'")])).toEqual([
    "fixture.yml job one step Once: matrix.os == 'linux' names a value the job's matrix does not have",
  ]);
  expect(
    matrixConditionViolations([
      fixture(`    if: \${{ matrix.shard == '4/4' }}
${SHARD_MATRIX}${PLAIN_JOB}`),
    ]),
  ).toEqual([
    "fixture.yml job one: matrix.shard == '4/4' names a value the job's matrix does not have",
  ]);
  const include = `    strategy:
      matrix:
        include:
          - project: firefox
            shard: 1/2
          - project: webkit
            shard: 2/2
`;
  expect(matrixConditionViolations([shardStep("matrix.project == 'webkit'", include)])).toEqual([]);
  expect(matrixConditionViolations([shardStep("matrix.shard == '1/3'", include)])).toHaveLength(1);
  const numbers = "    strategy:\n      matrix:\n        node: [22, 24]\n";
  expect(matrixConditionViolations([shardStep("matrix.node == '24'", numbers)])).toEqual([]);
  expect(matrixConditionViolations([shardStep("matrix.node == '20'", numbers)])).toHaveLength(1);
  expect(matrixConditionViolations([shardStep("matrix.shard == '1/3'", "")])).toHaveLength(1);
  const dynamic = "    strategy:\n      matrix: ${{ fromJSON(needs.plan.outputs.matrix) }}\n";
  expect(matrixConditionViolations([shardStep("matrix.shard == '1/3'", dynamic)])).toHaveLength(1);
});

test("planning#246 != and unquoted literals are checked against the matrix too", () => {
  expect(matrixConditionViolations([shardStep("matrix.shard != '1/4'")])).toEqual([
    "fixture.yml job one step Once: matrix.shard != '1/4' names a value the job's matrix does not have",
  ]);
  expect(matrixConditionViolations([shardStep("matrix.shard != '2/3'")])).toEqual([]);
  const numbers = "    strategy:\n      matrix:\n        node: [22, 24]\n        lint: [true]\n";
  expect(matrixConditionViolations([shardStep("matrix.node == 24", numbers)])).toEqual([]);
  expect(matrixConditionViolations([shardStep("matrix.node == 20", numbers)])).toEqual([
    "fixture.yml job one step Once: matrix.node == 20 names a value the job's matrix does not have",
  ]);
  expect(matrixConditionViolations([shardStep("20 != matrix.node", numbers)])).toHaveLength(1);
  expect(matrixConditionViolations([shardStep("matrix.lint == true", numbers)])).toEqual([]);
  expect(matrixConditionViolations([shardStep("matrix.lint == false", numbers)])).toHaveLength(1);
});

test("planning#246 a matrix reference the parser cannot read fails closed", () => {
  const unparsed = ["fixture.yml job one step Once: unparsed matrix condition"];
  for (const condition of [
    "matrix['shard'] == '1/4'",
    "contains(matrix.shard, '1/4')",
    "matrix.shard == matrix.other",
    "startsWith(matrix.shard, '1')",
  ])
    expect(matrixConditionViolations([shardStep(condition)]), condition).toEqual(unparsed);
});

test("planning#246 names and values compare case-insensitively, as GitHub does", () => {
  expect(matrixConditionViolations([shardStep("Matrix.Shard == '1/3'")])).toEqual([]);
  const os = "    strategy:\n      matrix:\n        OS: [Linux]\n";
  expect(matrixConditionViolations([shardStep("matrix.os == 'LINUX'", os)])).toEqual([]);
  expect(matrixConditionViolations([shardStep("MATRIX.os == 'windows'", os)])).toHaveLength(1);
});

test("planning#246 a doubled quote in a string literal is one quote", () => {
  const quoted = `    strategy:\n      matrix:\n        label: ["it's"]\n`;
  expect(matrixConditionViolations([shardStep("matrix.label == 'it''s'", quoted)])).toEqual([]);
});
