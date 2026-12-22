import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { withFakeGh } from "../lib/fake-gh";
import { cleanGitEnv } from "../lib/git-env";
import {
  evaluateReviewer,
  ghReviews,
  gitBinds,
  isApproved,
  ownerRecords,
  reviewedHead,
  reviewerRecordMain,
  type Deps,
  type ReviewContext,
} from "./reviewer-record";

const HEAD = "a".repeat(40);
const BASE = "b".repeat(40);
const code = ["apps/api/src/app.ts"];
const record = (sha: string, verdict = "Verdict: approve"): string =>
  `Independent review by agent\n\nReport.\n\n${verdict}\n\nReviewed-head: ${sha}\n`;

function decide(patch: Partial<ReviewContext> = {}) {
  const reads: string[] = [];
  const context: ReviewContext = {
    author: "person",
    paths: code,
    records: () => {
      reads.push("records");
      return [record(HEAD)];
    },
    binds: (reviewed) => HEAD.startsWith(reviewed),
    ...patch,
  };
  return { ...evaluateReviewer(context), reads };
}

test("planning#328 pull requests outside apps, packages and e2e, and planning#322 Renovate ones, pass with no lookup", () => {
  for (const patch of [
    { paths: ["docs/a.md", "README.md"] },
    { paths: [".vscode/settings.json", ".vscode/tasks.json", ".editorconfig"] },
    { paths: ["scripts/ci/ci-results.ts", ".github/workflows/quality.yml", "package.json"] },
    { paths: ["bun.lock", "tsconfig.base.json", "playwright.config.ts", ".claude/agents/x.md"] },
    {
      author: "renovate[bot]",
      paths: ["bun.lock", "apps/web/package.json", ".github/workflows/x.yml"],
    },
    { author: "renovate[bot]", paths: ["mise.toml", "mise.lock", "hk.pkl"] },
    // planning#328: mise's per-tool lock folders are outside apps/, packages/ and e2e/, so they need no record.
    {
      author: "renovate[bot]",
      paths: [
        "mise.lock",
        ".mise/locks/npm-renovate/45.43.4~aa673d8d/aube-lock.yaml",
        ".mise/locks/npm-renovate/45.43.4~aa673d8d/package.json",
      ],
    },
  ]) {
    const result = decide(patch);
    expect(result.decision, JSON.stringify(patch)).toBe("pass");
    expect(result.reads).toEqual([]);
  }
  // Any path under apps/, packages/ or e2e/, a `..` path, another bot or an empty change still needs a record.
  for (const patch of [
    { paths: ["docs/a.md", "apps/api/src/app.ts"] },
    { paths: ["scripts/x.ts", "packages/core/README.md"] },
    { paths: ["e2e/fare.e2e.ts"] },
    { paths: ["docs/../apps/web/x.ts"] },
    { paths: [] },
    { author: "renovate" },
    { author: "dependabot[bot]" },
    // A Renovate pull request touching any file Renovate does not manage needs a normal record.
    { author: "renovate[bot]" },
    { author: "renovate[bot]", paths: ["bun.lock", "apps/api/src/app.ts"] },
    { author: "renovate[bot]", paths: [".github/workflows/../x.yml"] },
    { author: "renovate[bot]", paths: [] },
  ])
    expect(decide({ ...patch, records: () => [] }).decision, JSON.stringify(patch)).toBe("pending");
});

test("planning#322 a bound approving record passes; a short SHA never counts", () => {
  expect(decide().decision).toBe("pass");
  expect(decide({ records: () => [record(HEAD.slice(0, 7))] }).decision).toBe("pending");
});

test("planning#322 no record, or none bound to the head, is pending", () => {
  expect(decide({ records: () => [] }).decision).toBe("pending");
  const stale = decide({ records: () => [record(BASE)] });
  expect(stale.decision).toBe("pending");
  expect(stale.reason).toContain("bun run review:post");
});

test("planning#322 the newest bound record decides: a missing or other verdict fails", () => {
  for (const verdict of [
    "",
    "Verdict: changes requested",
    "Verdict: approve\nVerdict: reject",
    "verdict: approve",
  ])
    expect(decide({ records: () => [record(HEAD, verdict), record(HEAD)] }).decision, verdict).toBe(
      "fail",
    );
  // A stale newer record is skipped; the newest bound one decides.
  expect(decide({ records: () => [record(BASE, ""), record(HEAD)] }).decision).toBe("pass");
});

test("planning#322 a record names its head on exactly one well-formed line", () => {
  expect(reviewedHead(`Reviewed-head: ${HEAD}`)).toBe(HEAD);
  expect(reviewedHead(`x\r\nReviewed-head: ${BASE}\r\n`)).toBe(BASE);
  for (const text of [
    "",
    "Reviewed-head: abcdef1",
    `Reviewed-head: ${HEAD.toUpperCase()}`,
    `Reviewed-head:  ${HEAD}`,
    `Reviewed-head: ${HEAD} `,
    `Reviewed-head: ${HEAD}a`,
    `Reviewed-head: ${HEAD}\nReviewed-head: ${HEAD}`,
    `> Reviewed-head: ${HEAD}`,
  ])
    expect(reviewedHead(text), text).toBeUndefined();
  expect(isApproved("x\nVerdict: approve\n")).toBe(true);
  for (const text of [
    "",
    "Verdict: approve ",
    "**Verdict:** approve",
    "Verdict: approve\nVerdict: approve",
  ])
    expect(isApproved(text), text).toBe(false);
});

test("planning#322 only the owner's reviews with a head line count, newest first; a bad answer throws", () => {
  const owner = { login: "O", type: "User" };
  const pages = [
    [
      { user: owner, body: `Reviewed-head: ${"1".repeat(40)}` },
      { user: { login: "o", type: "Bot" }, body: `Reviewed-head: ${"2".repeat(40)}` },
      { user: { login: "someone", type: "User" }, body: `Reviewed-head: ${"3".repeat(40)}` },
      { user: owner, body: "no head line" },
      { user: owner, body: null },
    ],
    [{ user: owner, body: `x\nReviewed-head: ${"4".repeat(40)}` }],
  ];
  expect(ownerRecords(pages, "o")).toEqual([
    `x\nReviewed-head: ${"4".repeat(40)}`,
    `Reviewed-head: ${"1".repeat(40)}`,
  ]);
  for (const bad of [
    {},
    [{}],
    [[{ body: "" }]],
    [[{ user: { login: 1 }, body: "" }]],
    [[{ user: owner, body: 1 }]],
  ])
    expect(() => ownerRecords(bad, "o"), JSON.stringify(bad)).toThrow(
      /not (?:a list|in the expected shape)/u,
    );
});

test("planning#322 gh lists every review page of the pull request", async () => {
  await withFakeGh(() => {
    process.env["FAKE_GH"] = 'stdout:[[{"id":1}]]';
    expect(ghReviews("o/r", "35")).toEqual([[{ id: 1 }]]);
    process.env["FAKE_GH"] = "fail";
    expect(() => ghReviews("o/r", "35")).toThrow("Command failed");
  });
}, 30000);

test("planning#322 a reviewed commit binds when it is the head or only base merges follow it", async () => {
  const dir = await mkdtemp(join(tmpdir(), "metro-binds-"));
  try {
    const git = (...args: string[]): string => {
      const result = Bun.spawnSync(["git", "-C", dir, ...args], { env: cleanGitEnv() });
      if (result.exitCode !== 0) throw new Error(result.stderr.toString());
      return result.stdout.toString().trim();
    };
    const commit = async (file: string): Promise<string> => {
      await writeFile(join(dir, file), file);
      git("add", file);
      git("commit", "-q", "-m", file);
      return git("rev-parse", "HEAD");
    };
    git("init", "-q", "-b", "main");
    git("config", "user.email", "test@example.com");
    git("config", "user.name", "Test");
    git("config", "commit.gpgsign", "false");
    await commit("root");
    git("checkout", "-q", "-b", "topic");
    const reviewed = await commit("topic-1");
    git("checkout", "-q", "main");
    const base = await commit("main-1");
    git("checkout", "-q", "topic");
    git("merge", "-q", "--no-edit", "main");
    const updated = git("rev-parse", "HEAD");
    const binds = (sha: string, head: string): boolean => gitBinds(base, head, sha, dir);
    expect(binds(reviewed, reviewed)).toBe(true);
    expect(binds(updated, updated)).toBe(true);
    expect(binds(reviewed, updated)).toBe(true);
    // A short name never binds: it could resolve to a tag or a branch.
    expect(binds(reviewed.slice(0, 7), updated)).toBe(false);
    const content = await commit("topic-2");
    expect(binds(reviewed, content)).toBe(false);
    expect(binds(content, reviewed)).toBe(false);
    expect(binds("1".repeat(40), content)).toBe(false);
    expect(binds("--all", content)).toBe(false);
    expect(() => gitBinds(base, "c".repeat(40), reviewed, dir)).toThrow("git merge-base failed");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 30000);

/** Read through a function so TypeScript does not narrow it to the value just assigned. */
function currentExit(): number | string | null | undefined {
  return process.exitCode;
}
const goodEnv = {
  BASE_SHA: BASE,
  HEAD_SHA: HEAD,
  REPOSITORY: "o/r",
  PR_NUMBER: "35",
  PR_AUTHOR: "person",
  GH_TOKEN: "tok-secret",
  GITHUB_OUTPUT: "/dev/null",
};
const ownerReview = (body: string) => [[{ user: { login: "o", type: "User" }, body }]];

function run(env: Record<string, string | undefined>, patch: Partial<Deps> = {}) {
  const errors: string[] = [];
  const logs: string[] = [];
  const calls: string[][] = [];
  const outputs: [string, string][] = [];
  const previous = process.exitCode;
  process.exitCode = 0;
  reviewerRecordMain(env, {
    output: (name, value) => outputs.push([name, value]),
    changedPaths: (base, head) => {
      calls.push([base, head]);
      return code;
    },
    reviews: (repository, number) => {
      calls.push([repository, number]);
      return ownerReview(record(HEAD));
    },
    binds: (base, head, reviewed) => {
      calls.push([base, head, reviewed]);
      return head === reviewed;
    },
    log: (m) => logs.push(m),
    error: (m) => errors.push(m),
    ...patch,
  });
  const exitCode = currentExit();
  process.exitCode = previous;
  return { errors, logs, exitCode, calls, outputs };
}

test("planning#211 the entry point reports pass, pending or fail with the reason; only fail exits 1", () => {
  const pass = run(goodEnv);
  expect(pass.exitCode ?? 0).toBe(0);
  expect(pass.calls).toEqual([
    [BASE, HEAD],
    ["o/r", "35"],
    [BASE, HEAD, HEAD],
  ]);
  expect(pass.outputs).toEqual([
    ["decision", "pass"],
    ["summary", "Review record bound to the head approves it."],
  ]);
  const pending = run(goodEnv, { reviews: () => [[]] });
  expect(pending.exitCode ?? 0).toBe(0);
  expect(pending.errors).toEqual([]);
  expect(pending.outputs[0]).toEqual(["decision", "pending"]);
  expect(pending.outputs[1]?.[1]).toBe((pending.logs[0] ?? "").slice(0, 140));
  const fail = run(goodEnv, { reviews: () => ownerReview(record(HEAD, "Verdict: no")) });
  expect(fail.exitCode).toBe(1);
  expect(fail.outputs[0]).toEqual(["decision", "fail"]);
});

test("planning#322 the entry point rejects missing or malformed settings before any git or GitHub call", () => {
  for (const patch of [
    { BASE_SHA: "--output=x" },
    { HEAD_SHA: undefined },
    { REPOSITORY: undefined },
    { REPOSITORY: "o/r/extra" },
    { REPOSITORY: "../x" },
    { PR_NUMBER: "0" },
    { PR_NUMBER: "35; id" },
    { GH_TOKEN: "" },
    { GITHUB_OUTPUT: undefined },
    { PR_AUTHOR: undefined },
    { PR_AUTHOR: "a b" },
    { PR_AUTHOR: "renovate[bot]x" },
  ]) {
    const result = run({ ...goodEnv, ...patch });
    expect(result.exitCode, JSON.stringify(patch)).toBe(1);
    expect(result.calls).toEqual([]);
    expect(result.outputs).toEqual([]);
  }
});

test("planning#322 a failed read fails closed with fixed text and no decision", () => {
  for (const patch of [
    { reviews: () => ({ message: "tok-secret" }) },
    {
      reviews: () => {
        throw new Error("tok-secret");
      },
    },
    {
      binds: () => {
        throw new Error("tok-secret");
      },
    },
  ]) {
    const result = run(goodEnv, patch);
    expect(result.exitCode).toBe(1);
    expect(result.outputs).toEqual([]);
    expect(result.errors).toEqual([
      "The Reviewer record could not be evaluated: a git or GitHub read failed.",
    ]);
  }
});

test("planning#322 the default dependencies use real git, gh and the output file", async () => {
  const head = Bun.spawnSync(["git", "rev-parse", "HEAD"]).stdout.toString().trim();
  const dir = await mkdtemp(join(tmpdir(), "metro-output-"));
  const outputFile = join(dir, "output");
  const previous = process.exitCode;
  process.exitCode = 0;
  try {
    await withFakeGh(() => {
      process.env["FAKE_GH"] = `stdout:${JSON.stringify(ownerReview(record(head)))}`;
      reviewerRecordMain({
        ...goodEnv,
        BASE_SHA: head,
        HEAD_SHA: head,
        GITHUB_OUTPUT: outputFile,
      });
    });
    expect(currentExit() ?? 0).toBe(0);
    // An empty diff counts as product code, so the record decides.
    expect(await readFile(outputFile, "utf8")).toBe(
      "decision=pass\nsummary=Review record bound to the head approves it.\n",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
    process.exitCode = previous;
  }
}, 30000);
