import { withFakeGh } from "../lib/fake-gh.ts";
import { expectRejection } from "../lib/test-support.ts";
import {
  assertReadOnly,
  formatReport,
  hasFailure,
  realGh,
  runCli,
  runPreflight,
  type Finding,
  type Gh,
  type PreflightOptions,
  validateTag,
} from "./cutover-preflight.ts";

const REPO = "o/r";
const OPTIONS: PreflightOptions = {
  repo: REPO,
  integration: "feature/metro-rebuild",
  tag: "v1.0.0",
};

/** The live list on rulesets 26426527 and 26467450, read back 2026-12-15 (planning#263). */
const REQUIRED = [
  { context: "Quality gates", integration_id: 15368 },
  { context: "Reviewer record", integration_id: 15368 },
  { context: "Dependency review", integration_id: 15368 },
  { context: "Analyze (javascript-typescript)", integration_id: 15368 },
  { context: "Analyze (actions)", integration_id: 15368 },
  { context: "CodeQL", integration_id: 57789 },
];

const GOOD_RULESET = {
  id: 7,
  name: "Rebuild quality gates (main)",
  enforcement: "active",
  conditions: { ref_name: { include: ["refs/heads/main"], exclude: [] } },
  rules: [
    { type: "deletion" },
    { type: "non_fast_forward" },
    { type: "required_signatures" },
    {
      type: "pull_request",
      parameters: { required_approving_review_count: 0, require_code_owner_review: false },
    },
    {
      type: "required_status_checks",
      parameters: {
        required_status_checks: REQUIRED,
      },
    },
  ],
};

const FEATURE_RULESET = {
  id: 8,
  name: "other",
  enforcement: "active",
  conditions: { ref_name: { include: ["refs/heads/feature/metro-rebuild"], exclude: [] } },
  rules: [
    {
      type: "required_status_checks",
      parameters: {
        required_status_checks: REQUIRED,
      },
    },
  ],
};

const COMPARE = `api repos/${REPO}/compare/main...feature/metro-rebuild?per_page=100&page=1`;
const CHECK_RUNS = `api repos/${REPO}/commits/fff/check-runs?per_page=100`;
const NOT_FOUND = new Error("gh: Not Found (HTTP 404)");

function withChecks(
  ruleset: typeof GOOD_RULESET | typeof FEATURE_RULESET,
  checks: { context: string; integration_id?: number }[],
): Record<string, unknown> {
  return {
    ...ruleset,
    rules: ruleset.rules.map((rule) =>
      rule.type === "required_status_checks"
        ? { type: rule.type, parameters: { required_status_checks: checks } }
        : rule,
    ),
  };
}

function commit(sha: string, verified: boolean): Record<string, unknown> {
  return { sha, commit: { verification: { verified } } };
}

function responses(): Record<string, unknown> {
  return {
    [`api repos/${REPO}`]: { default_branch: "master" },
    [`api repos/${REPO}/branches/main`]: { commit: { sha: "aaa" } },
    [`api repos/${REPO}/branches/master`]: { commit: { sha: "mmm" } },
    [`api repos/${REPO}/branches/feature/metro-rebuild`]: { commit: { sha: "fff" } },
    [COMPARE]: {
      status: "ahead",
      ahead_by: 2,
      commits: [commit("1111111111aaaa", true), commit("2222222222bbbb", true)],
    },
    [`api repos/${REPO}/immutable-releases`]: { enabled: false, enforced_by_owner: false },
    [`api repos/${REPO}/rulesets`]: [{ id: 7 }, { id: 8 }],
    [`api repos/${REPO}/rulesets/7`]: GOOD_RULESET,
    [`api repos/${REPO}/rulesets/8`]: FEATURE_RULESET,
    [CHECK_RUNS]: {
      check_runs: [{ name: "Quality gates", status: "completed", conclusion: "success" }],
    },
    [`api repos/${REPO}/git/ref/tags/v1.0.0`]: NOT_FOUND,
    [`api repos/${REPO}/git/ref/tags/v0.0.1`]: { ref: "refs/tags/v0.0.1" },
    [`api repos/${REPO}/git/ref/tags/v0.0.2`]: { ref: "refs/tags/v0.0.2" },
    [`api repos/${REPO}/pages`]: { build_type: "workflow", html_url: "https://x/y" },
    [`pr list --repo ${REPO} --state open --json number,baseRefName --limit 200`]: [
      { number: 5, baseRefName: "master" },
    ],
  };
}

function fakeGh(overrides: Record<string, unknown> = {}): { gh: Gh; calls: string[][] } {
  const table = { ...responses(), ...overrides };
  const calls: string[][] = [];
  const gh: Gh = (args) => {
    calls.push([...args]);
    const key = args.join(" ");
    if (!(key in table)) return Promise.reject(new Error(`unexpected gh call: ${key}`));
    const value = table[key];
    return value instanceof Error ? Promise.reject(value) : Promise.resolve(JSON.stringify(value));
  };
  return { gh, calls };
}

function find(findings: Finding[], id: string): Finding {
  const found = findings.find((finding) => finding.id === id);
  if (!found) throw new Error(`no finding ${id}; have ${findings.map((f) => f.id).join(", ")}`);
  return found;
}

/** The finding `id` after one gh response is replaced. */
async function findingWith(overrides: Record<string, unknown>, id: string): Promise<Finding> {
  return find(await runPreflight(fakeGh(overrides).gh, OPTIONS), id);
}

test("METRO-34 preflight passes every verifiable precondition, leaves the ticket checks manual and only reads", async () => {
  const { gh, calls } = fakeGh();
  const findings = await runPreflight(gh, OPTIONS);
  expect(findings.filter((f) => f.status === "fail")).toEqual([]);
  expect(hasFailure(findings)).toBe(false);
  for (const id of ["main-fast-forward", "main-ruleset", "quality-gates-green", "release-tag-free"])
    expect(find(findings, id).status).toBe("pass");
  expect(find(findings, "ready-tickets").status).toBe("manual");
  expect(find(findings, "open-pull-requests").detail).toContain("#5");
  // Independent of assertReadOnly: only `gh api repos/...` with no flag, or `gh pr list`.
  expect(calls.length).toBeGreaterThan(8);
  for (const args of calls) expect(() => assertReadOnly(args)).not.toThrow();
  expect(
    calls.filter((args) =>
      args[0] === "api"
        ? args.length !== 2 || !(args[1] ?? "").startsWith("repos/")
        : args[0] !== "pr" || args[1] !== "list",
    ),
  ).toEqual([]);
});

test("METRO-34 the read-only guard rejects writes and unknown commands", () => {
  for (const args of [
    ["api", "repos/o/r", "-X", "PATCH"],
    ["api", "repos/o/r", "--method=DELETE"],
    ["api", "repos/o/r", "-XDELETE"],
    ["api", "repos/o/r", "-f", "default_branch=main"],
    ["api", "repos/o/r", "-Fa=b"],
    ["api", "repos/o/r", "--raw-field", "a=b"],
    ["api", "repos/o/r", "--input", "body.json"],
    ["api", "repos/o/r", "-H", "X-Http-Method-Override: DELETE"],
    ["api", "repos/o/r", "--hostname", "evil.example"],
    ["api", "graphql"],
    ["api", "repos/o/r", "repos/o/s"],
    ["api", "repos/o/r", "--jq"],
    ["pr", "list", "--web"],
    ["pr", "list", "extra"],
    ["pr", "edit", "1", "--base", "main"],
    ["release", "create", "v1.0.0"],
    [],
  ]) {
    expect(() => assertReadOnly(args)).toThrow(
      `cutover-preflight is read-only; refusing gh ${args.join(" ")}`,
    );
  }
  expect(() =>
    assertReadOnly(["api", "repos/o/r/rulesets", "-q", ".[].id", "--paginate"]),
  ).not.toThrow();
});

test("METRO-34 the real gh runner refuses a write before starting any process", async () => {
  await expectRejection(realGh(["pr", "merge", "1"]), "read-only");
});

test("METRO-34 preflight refuses a tag, repository or branch that would change an API path", async () => {
  const { gh, calls } = fakeGh();
  for (const bad of [
    { tag: "v1.0.0/../x" },
    { repo: "o/r/../../user" },
    { repo: "o/r?x=1" },
    { integration: "a..b" },
    { integration: "-x" },
    { recordedMasterSha: "abc" },
  ])
    await expectRejection(runPreflight(gh, { ...OPTIONS, ...bad }));
  expect(calls).toEqual([]);
});

test("METRO-34 METRO-92 each preflight check fails on its own broken precondition", async () => {
  const cases: [string, Record<string, unknown>][] = [
    ["default-branch", { [`api repos/${REPO}`]: { default_branch: "main" } }],
    ["main-exists", { [`api repos/${REPO}/branches/main`]: NOT_FOUND, [COMPARE]: NOT_FOUND }],
    ["main-fast-forward", { [COMPARE]: { status: "diverged", ahead_by: 0, commits: [] } }],
    ["release-tag-free", { [`api repos/${REPO}/git/ref/tags/v1.0.0`]: { ref: "x" } }],
    ["legacy-tags", { [`api repos/${REPO}/git/ref/tags/v0.0.2`]: NOT_FOUND }],
    // An unexpected gh failure is a visible failure, not a crash.
    ["main-ruleset", { [`api repos/${REPO}/rulesets`]: new Error("gh: HTTP 500 server error") }],
    [
      "quality-gates-green",
      {
        [CHECK_RUNS]: {
          check_runs: [{ name: "Quality gates", status: "completed", conclusion: "failure" }],
        },
      },
    ],
    [
      "quality-gates-green",
      {
        [CHECK_RUNS]: {
          check_runs: [{ name: "Quality gates", status: "in_progress", conclusion: null }],
        },
      },
    ],
    ["immutable-releases", { [`api repos/${REPO}/immutable-releases`]: new Error("HTTP 500") }],
    ["pages", { [`api repos/${REPO}/pages`]: new Error("gh: Server Error (HTTP 500)") }],
  ];
  for (const [id, overrides] of cases) {
    const finding = await findingWith(overrides, id);
    expect(finding.status, id).toBe("fail");
  }
  expect((await findingWith(cases[2]?.[1] ?? {}, "main-fast-forward")).detail).toContain(
    "compare status is diverged",
  );
  const noRun = await findingWith({ [CHECK_RUNS]: { check_runs: [] } }, "quality-gates-green");
  expect(noRun.status).toBe("fail");
  expect(noRun.detail).toContain("pull request to main");
});

test("METRO-34 preflight fails when the main ruleset is not active or lacks a required rule", async () => {
  for (const mutate of [
    { ...GOOD_RULESET, enforcement: "evaluate" },
    { ...GOOD_RULESET, rules: GOOD_RULESET.rules.filter((r) => r.type !== "required_signatures") },
    { ...GOOD_RULESET, rules: GOOD_RULESET.rules.filter((r) => r.type !== "deletion") },
    withChecks(GOOD_RULESET, [{ context: "Other" }]),
    { ...GOOD_RULESET, conditions: { ref_name: { include: ["refs/heads/other"], exclude: [] } } },
  ]) {
    const finding = await findingWith({ [`api repos/${REPO}/rulesets/7`]: mutate }, "main-ruleset");
    expect(finding.status).toBe("fail");
  }
});

test("planning#273 preflight fails when any required check is missing from either ruleset or comes from another app", async () => {
  expect(find(await runPreflight(fakeGh().gh, OPTIONS), "required-checks").status).toBe("pass");
  for (const [id, ruleset, branch] of [
    [7, GOOD_RULESET, "refs/heads/main"],
    [8, FEATURE_RULESET, "refs/heads/feature/metro-rebuild"],
  ] as const) {
    for (const [index, check] of REQUIRED.entries()) {
      const others = REQUIRED.filter((_, other) => other !== index);
      for (const checks of [others, [...others, { context: check.context }]]) {
        const finding = await findingWith(
          { [`api repos/${REPO}/rulesets/${String(id)}`]: withChecks(ruleset, checks) },
          "required-checks",
        );
        expect(finding.status).toBe("fail");
        expect(finding.detail).toBe(
          `${branch} does not require "${check.context}" from app ${String(check.integration_id)}`,
        );
      }
    }
  }
});

test("planning#273 preflight counts only an active ruleset as requiring a check", async () => {
  for (const [id, ruleset, branch] of [
    [7, GOOD_RULESET, "refs/heads/main"],
    [8, FEATURE_RULESET, "refs/heads/feature/metro-rebuild"],
  ] as const) {
    for (const enforcement of ["disabled", "evaluate"]) {
      const finding = await findingWith(
        { [`api repos/${REPO}/rulesets/${String(id)}`]: { ...ruleset, enforcement } },
        "required-checks",
      );
      expect(finding.status).toBe("fail");
      expect(finding.detail).toContain(`${branch} does not require "Quality gates" from app 15368`);
      expect(finding.detail).toContain(`${branch} does not require "CodeQL" from app 57789`);
    }
  }
});

test("METRO-34 preflight fails and names every unverified commit, across pages, and fails on a partial list", async () => {
  const unverified = await findingWith(
    {
      [COMPARE]: {
        status: "ahead",
        ahead_by: 3,
        commits: [
          commit("aaaaaaaaaaaa", true),
          commit("bbbbbbbbbbbb", false),
          { sha: "cccccccccccc" },
        ],
      },
    },
    "commits-verified",
  );
  expect(unverified.status).toBe("fail");
  expect(unverified.detail).toContain("bbbbbbbbb");
  expect(unverified.detail).toContain("ccccccccc");
  expect(unverified.detail).not.toContain("aaaaaaaaa");

  const hundred = Array.from({ length: 100 }, (_, index) => commit(`sha${String(index)}`, true));
  const paged = await findingWith(
    {
      [COMPARE]: { status: "ahead", ahead_by: 101, commits: hundred },
      [`api repos/${REPO}/compare/main...feature/metro-rebuild?per_page=100&page=2`]: {
        status: "ahead",
        ahead_by: 101,
        commits: [commit("p2d", false)],
      },
    },
    "commits-verified",
  );
  expect(paged.detail).toContain("p2d");
  const short = await findingWith(
    { [COMPARE]: { status: "ahead", ahead_by: 1200, commits: hundred } },
    "commits-verified",
  );
  expect(short.status).toBe("fail");
});

const pageUrl = (page: number) =>
  `api repos/${REPO}/compare/main...feature/metro-rebuild?per_page=100&page=${String(page)}`;

test("planning#282 commits-verified pages through more than 10 pages and fails when a page comes back empty", async () => {
  const AHEAD = 1332;
  const pages = (last: number, unverifiedOn?: number): Record<string, unknown> =>
    Object.fromEntries(
      Array.from({ length: last }, (_, index) => {
        const page = index + 1;
        const size = Math.min(100, AHEAD - index * 100);
        const list = Array.from({ length: size }, (__, at) =>
          commit(`p${String(page)}c${String(at)}`, page !== unverifiedOn),
        );
        return [pageUrl(page), { status: "ahead", ahead_by: AHEAD, commits: list }];
      }),
    );

  const all = await findingWith(pages(14), "commits-verified");
  expect(all.status).toBe("pass");
  expect(all.detail).toContain(`all ${String(AHEAD)} commits`);

  const lastPageUnverified = await findingWith(pages(14, 14), "commits-verified");
  expect(lastPageUnverified.status).toBe("fail");
  expect(lastPageUnverified.detail).toContain("p14c0");

  const emptyPage = await findingWith(
    { ...pages(11), [pageUrl(12)]: { status: "ahead", ahead_by: AHEAD, commits: [] } },
    "commits-verified",
  );
  expect(emptyPage.status).toBe("fail");
  expect(emptyPage.detail).toContain(`only 1100 of ${String(AHEAD)} commits`);
});

test("planning#282 commits-verified counts distinct SHAs, so a page the API repeats cannot fill the count", async () => {
  const first = Array.from({ length: 100 }, (_, index) => commit(`r${String(index)}`, true));
  const page = { status: "ahead", ahead_by: 200, commits: first };
  const repeated = await findingWith(
    { [pageUrl(1)]: page, [pageUrl(2)]: page },
    "commits-verified",
  );
  expect(repeated.status).toBe("fail");
  expect(repeated.detail).toContain("only 100 of 200 commits");
  const overlapping = await findingWith(
    {
      [pageUrl(1)]: page,
      [pageUrl(2)]: { ...page, commits: [...first.slice(50), commit("r100", true)] },
      [pageUrl(3)]: page,
    },
    "commits-verified",
  );
  expect(overlapping.status).toBe("fail");
  expect(overlapping.detail).toContain("only 101 of 200 commits");
});

test("METRO-34 only gh's 'HTTP 404' counts as absent, never other text containing 404 or 'not found'", async () => {
  for (const text of [
    "gh: Server Error (HTTP 500) while reading 404 items",
    "repository not found in the local cache",
  ]) {
    const finding = await findingWith(
      { [`api repos/${REPO}/git/ref/tags/v1.0.0`]: new Error(text) },
      "release-tag-free",
    );
    expect(finding.status).toBe("fail");
    expect(finding.detail).toContain("could not be checked");
  }
  const missing = await runPreflight(
    fakeGh({
      [`api repos/${REPO}/immutable-releases`]: NOT_FOUND,
      [`api repos/${REPO}/pages`]: NOT_FOUND,
    }).gh,
    OPTIONS,
  );
  expect(find(missing, "immutable-releases").status).toBe("pass");
  expect(find(missing, "pages")).toMatchObject({ status: "info", detail: "Pages is not enabled" });
});

test("METRO-34 preflight compares the live master head with the recorded SHA", async () => {
  const live = "a".repeat(40);
  const same = fakeGh({ [`api repos/${REPO}/branches/master`]: { commit: { sha: live } } }).gh;
  expect(
    find(await runPreflight(same, { ...OPTIONS, recordedMasterSha: live }), "master-sha").status,
  ).toBe("pass");
  const moved = find(
    await runPreflight(same, { ...OPTIONS, recordedMasterSha: "b".repeat(40) }),
    "master-sha",
  );
  expect(moved.status).toBe("fail");
  expect(moved.detail).toContain("stale");
});

test("METRO-34 the command prints the report and sets the exit code from the findings", async () => {
  const lines: string[] = [];
  const originalLog = console.log;
  const previous = process.exitCode;
  console.log = (line: string) => void lines.push(line);
  try {
    process.exitCode = 0;
    await runCli(["--repo", REPO, "--tag", "v1.0.0"], fakeGh().gh);
    expect(process.exitCode).toBe(0);
    expect(lines.join("\n")).toMatch(/MANUAL\s+ready-tickets/u);
    expect(lines.join("\n")).toContain("Result: no failures");
    await runCli(["--repo", REPO, "--tag", "v1.0.0", "--master-sha", "c".repeat(40)], fakeGh().gh);
    expect(process.exitCode).toBe(1);
    await expectRejection(runCli(["--tag"], fakeGh().gh), "--tag needs a value");
  } finally {
    console.log = originalLog;
    process.exitCode = previous ?? 0;
  }
  expect(formatReport([{ id: "x", status: "fail", title: "t", detail: "d" }])).toContain(
    "Result: 1 failure",
  );
});

test("METRO-92 the real gh runner returns stdout, and a failure carries gh's own output", async () => {
  await withFakeGh(async () => {
    // Node resolves the first argument ("api") as a script path, so only the tail is the same.
    expect(await realGh(["api", "repos/o/r"])).toMatch(/^listing .*api repos\/o\/r$/u);
    process.env["FAKE_GH"] = "fail";
    await expectRejection(realGh(["api", "repos/o/r"]), "gh: denied by policy");
  });
}, 60000);

// Moved with validateTag from the retired release-sync script (planning#172).
test("METRO-14 invalid tags are rejected, valid ones pass, and control characters cannot inject into the log", () => {
  for (const tag of [
    "1.2.0",
    "v1.2",
    "v01.2.3",
    "v1.2.3;rm",
    "v1.2.3-",
    "v1.0.0+build.5",
    "V1.0.0",
  ]) {
    expect(() => validateTag(tag)).toThrow("Tag must look like");
  }
  for (const tag of ["v0.0.0", "v10.20.30-rc.1", "v1.0.0-sync-test"])
    expect(validateTag(tag)).toBe(tag);
  let message = "";
  try {
    validateTag("v1.0.0\n::error::boom");
  } catch (error) {
    message = String(error);
  }
  expect(message).not.toContain("\n::error::");
  expect(message).toContain("\\n::error::");
});
