import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { cleanGitEnv } from "../lib/git-env";
import { fastestMs } from "../lib/test-timing";
import {
  LookupError,
  type Lookups,
  type PrCommit,
  type RecordKind,
  type RecordText,
} from "./reviewer-lookups";
import {
  evaluateReviewer,
  gitChangedPaths,
  gitVersionBumpOnly,
  gitProcessEnv,
  isDocsOnly,
  isRenovateUpdate,
  readReviewerValue,
  reviewerRecordMain,
  reviewTier,
  versionBumpOnly,
  type ReviewContext,
} from "./reviewer-record";

const hex = (char: string): string => char.repeat(40);
const BASE = hex("0");
const FIRST = hex("1");
const HEAD = hex("2");
const BASE_PARENT = hex("e");

const link = "https://github.com/o/r/pull/35#issuecomment-1";
const identity = "independent-reviewer subagent";
const valid = `independent-reviewer subagent (.claude/agents/independent-reviewer.md), session: r-123 on 2026-11-04, disposition ${link}`;
const body = (reviewer: string): string =>
  `## Ticket\n\n- Ticket ID: METRO-1\n\n## Reviewer\n\n${reviewer}\n\n## Checks run\n\nbun run check: pass\n`;
const pendingBody = (): string =>
  "## Ticket\n\n- Ticket ID: planning#211\n\n## Reviewer pending\n\nPending: the coordinator posts the record.\n\n## Review disposition\n\nnone\n";
const crlf = (text: string): string => text.replaceAll("\n", "\r\n");
/** A product path: Tier C, so a record needs the full shape (planning#226). */
const code = ["apps/api/src/app.ts"];
/** A Renovate-style bump: Tier B when the manifest counts as a version-only change (planning#286). */
const tierB = ["apps/web/package.json", "bun.lock"];
/** The full (Tier C) record: a report with a Dispositions heading. */
const DISPOSITIONS = "Report.\n\n## Dispositions\n\n- Minor: fixed in abc1234.\n\n";

const commit = (sha: string, ...parents: string[]): PrCommit => ({ sha, parents });
/** FIRST on top of the base, HEAD on top of FIRST: the reviewed commit is FIRST or HEAD. */
const linear = [commit(FIRST, BASE), commit(HEAD, FIRST)];
const issueTarget = "https://api.github.com/repos/o/r/issues/35";
const reviewTarget = "https://api.github.com/repos/o/r/pulls/35";

interface Fake {
  readonly records?: Record<string, RecordText | Error>;
  readonly commits?: readonly PrCommit[] | Error;
  /** Answers for successive commit-list reads (the last one repeats); overrides `commits`. */
  readonly commitReads?: readonly (readonly PrCommit[] | Error)[];
  readonly ancestors?: readonly string[] | Error;
  /** Manifests that differ only in their dependency fields. */
  readonly dependencyOnly?: readonly string[];
  /** Owner comment ids with a Reviewed-head line, newest first (planning#286). */
  readonly ownerRecords?: readonly string[] | Error;
  /** The pull request author login; a person by default. */
  readonly author?: string;
}
/** Rejects with `found` when it is an error, else resolves to it. */
const answer = <T>(found: T | Error): Promise<T> =>
  found instanceof Error ? Promise.reject(found) : Promise.resolve(found);
/** Lookups that answer from memory; `requested` records every call so a test can prove what was (not) read. */
function fakeLookups(fake: Fake = {}): { readonly lookups: Lookups; readonly requested: string[] } {
  const requested: string[] = [];
  const lookups: Lookups = {
    record: (kind: RecordKind, id: string) => {
      requested.push(`record ${kind} ${id}`);
      return answer(
        fake.records?.[`${kind}-${id}`] ?? {
          body: `${DISPOSITIONS}Reviewed-head: ${HEAD}\n`,
          target: issueTarget,
        },
      );
    },
    commits: () => {
      requested.push("commits");
      const reads = fake.commitReads;
      const count = requested.filter((call) => call === "commits").length;
      return answer(
        reads === undefined
          ? (fake.commits ?? linear)
          : (reads[Math.min(count, reads.length) - 1] ?? linear),
      );
    },
    ownerRecordIds: () => {
      requested.push("owner comments");
      return answer(fake.ownerRecords ?? []);
    },
    isBaseAncestor: (sha) => {
      requested.push(`ancestor ${sha}`);
      const found = fake.ancestors ?? [];
      return answer(found instanceof Error ? found : found.includes(sha));
    },
  };
  return { lookups, requested };
}

/** One decision with its own spies: the lookups it made and the pauses it took. */
async function decide(
  text: string | null | undefined,
  paths: readonly string[] = code,
  fake: Fake = {},
  head = HEAD,
) {
  const spy = fakeLookups(fake);
  const pauses: number[] = [];
  const context: ReviewContext = {
    owner: "o",
    repo: "r",
    number: 35,
    head,
    author: fake.author ?? "person",
    lookups: spy.lookups,
    dependencyOnly: (path) => fake.dependencyOnly?.includes(path) ?? false,
    sleep: (milliseconds) => {
      pauses.push(milliseconds);
      return Promise.resolve();
    },
  };
  const result = await evaluateReviewer(text, paths, context);
  const reads = spy.requested.filter((call) => call === "commits").length;
  return { result, requested: spy.requested, pauses, reads };
}
const ok = async (text: string, paths: readonly string[] = code, fake: Fake = {}) =>
  (await decide(text, paths, fake)).result.ok;
/** A record holding exactly `text`. */
const rawRecord = (text: string, target = issueTarget): Fake => ({
  records: { "issuecomment-1": { body: text, target } },
});
/** A full record: `text` after a report with a Dispositions heading. */
const recordWith = (text: string, target = issueTarget): Fake =>
  rawRecord(`${DISPOSITIONS}${text}`, target);
const reviewedFirst = recordWith(`Reviewed-head: ${FIRST}`);

test("METRO-134 a recorded reviewer passes, in every body shape GitHub renders the same", async () => {
  for (const text of [
    body(valid),
    `## Reviewer\n${valid}`,
    `### reviewer\n${valid}`,
    crlf(body(valid)),
    body(`independent-reviewer subagent, run 42, disposition ${link}`),
    body(`<!-- keep -->${valid}<!-- tail -->`),
    body(`${identity}, dependency graph checked, ${link}`),
    `## Reviewer\n\n### Details\n${valid}\n\n#### More\nextra\n\n## Checks run\nnone`,
    `## Reviewer\n\`\`\`\n## Ticket\n${valid}\n\`\`\`\n## Checks run\nx`,
    `## Reviewer\n\`\`\`\n${valid}`,
    `${body(valid)}\n\`\`\`\n## Reviewer\n\`\`\`\n\n<!--\n## Reviewer pending\n-->\n`,
  ])
    expect(await ok(text), text).toBe(true);
});

test("METRO-36 a missing, hidden, empty or placeholder Reviewer value fails", async () => {
  for (const text of [
    null,
    undefined,
    "",
    "## Ticket\n\nMETRO-1\n",
    body("<!-- Reviewer identity or agent definition, session or run, disposition link. -->"),
    body("   \n \t "),
    body("TBD"),
    body("n/a"),
    body(link),
    body(`[x](${link})`),
    body(`<!-- ${valid} -->`),
    `## Reviewer\n<!-- ${valid}`,
    `<!--\n## Reviewer\n${valid}\n-->\n## Ticket\nx`,
    body("<!-- a -->TBD<!-- b -->"),
    "```\n## Reviewer\n" + valid + "\n```",
    `~~~\n## Reviewer\n${valid}\n~~~`,
    "````\n```\n## Reviewer\n" + valid + "\n````",
    `Reviewer\n--------\n${valid}`,
    body("aaaaaaaaaaaa"),
    body("Independent review pending (to be recorded)"),
    body(`${identity} PENDING ${link}`),
    body(`${identity} session: later, to be added ${link}`),
    body(`${identity} not yet run ${link}`),
    body(`${identity} will be run, ${link}`),
    body(`${identity} fill in later ${link}`),
    // One sample per PLACEHOLDER alternative (reviewer-record.ts), each with an identity and a link present.
    body(`${identity} todo ${link}`),
    body(`${identity} placeholder ${link}`),
    body(`${identity}, to be done, ${link}`),
    body(`${identity}, to be filled later, ${link}`),
    body(`${identity} none yet ${link}`),
    body(`${identity} TBD ${link}`),
    body(`${identity} n/a ${link}`),
  ]) {
    const { result } = await decide(text);
    expect(result.ok, String(text)).toBe(false);
    expect(result.pending).toBeUndefined();
  }
});

test("planning#286 a docs or tests only change (Tier A) passes whatever the body says, with no lookup", async () => {
  for (const paths of [
    ["docs/agents/workflow.md"],
    ["docs/a.md", "README.md"],
    ["e2e/fare.e2e.ts", "e2e/ax-tree.ts"],
    ["packages/core/src/geo/distance.test.ts", "apps/web/test-support/lazy.ts", "docs/a.md"],
  ])
    for (const text of [
      body("None (Docs Only): wording fix"),
      body("pending"),
      body(""),
      body("TBD"),
      pendingBody(),
      `${body(valid)}\n## Reviewer pending\n\nold\n`,
      "",
      null,
    ]) {
      const { result, requested } = await decide(text, paths);
      expect(result.ok, `${paths.join(",")} ${String(text)}`).toBe(true);
      expect(result.reason).toContain("Tier A");
      expect(requested).toEqual([]);
    }
  // The marker is refused on any other change, and an empty change is never Tier A.
  for (const paths of [
    ["docs/a.md", "scripts/x.ts"],
    ["e2e/a.e2e.ts", "apps/api/src/app.ts"],
    [],
  ]) {
    const { result } = await decide(body("none (docs only)"), paths);
    expect(result.ok, paths.join(",")).toBe(false);
    expect(result.reason).toContain("docs only");
  }
});

test("METRO-36 only markdown under docs/ and at the root counts as documentation", () => {
  expect(isDocsOnly(["docs/a.md", "docs/x/y/b.md", "README.md", "AGENTS.md"])).toBe(true);
  for (const path of [
    ".claude/agents/independent-reviewer.md",
    ".github/pull_request_template.md",
    "docs/agents/skills.lock.json",
    "packages/a/README.md",
    "scripts/x.ts",
    "docs/../scripts/x.md",
    "docs\\a.md",
  ])
    expect(isDocsOnly([path]), path).toBe(false);
  expect(isDocsOnly([])).toBe(false);
});

test("planning#211 planning#286 a Reviewer pending section or a pending Reviewer value is pending, with no lookup", async () => {
  for (const paths of [code, tierB])
    for (const text of [
      pendingBody(),
      "### reviewer pending ###\nwait\n",
      "#  Reviewer   Pending\n",
      body("pending"),
      body("Pending"),
      body("PENDING: the coordinator posts the record."),
      crlf(body("pending <!-- the coordinator posts the record -->")),
    ]) {
      const { result, requested } = await decide(text, paths, {
        dependencyOnly: ["apps/web/package.json"],
      });
      expect(result.ok, text).toBe(false);
      expect(result.pending, text).toBe(true);
      expect(result.reason).toContain("pending");
      expect(requested).toEqual([]);
    }
  // A value that only mentions pending later is a placeholder, which fails.
  for (const text of [body(`${identity} pending ${link}`), body("pendingx")])
    expect((await decide(text)).result.pending, text).toBeUndefined();
  // A hidden, quoted or misspelt heading is not a pending section.
  for (const text of [
    "<!--\n## Reviewer pending\n-->\n",
    "```\n## Reviewer pending\n```\n",
    "Reviewer pending\n",
    "## Reviewer pending soon\n",
  ])
    expect((await decide(text)).result.pending, text).toBeUndefined();
});

test("planning#211 more than one Reviewer section fails, whatever the mix", async () => {
  for (const text of [
    `${body(valid)}\n## Reviewer pending\n\nold\n`,
    `${pendingBody()}\n## Reviewer\n\n${valid}\n`,
    `${body(valid)}\n### Reviewer\n\n${valid}\n`,
    `## Reviewer\n\n## Reviewer\n${valid}`,
    `## Reviewer\n\n<!-- empty template -->\n\n${pendingBody()}`,
  ]) {
    const { result } = await decide(text);
    expect(result.ok).toBe(false);
    expect(result.pending).toBeUndefined();
    expect(result.reason).toContain("more than one Reviewer section");
  }
});

test("METRO-36 an extremely long body is handled quickly and still decided correctly", async () => {
  const filler = "x ".repeat(500_000);
  const decideAll = (): Promise<boolean>[] => [
    ok(`${filler}\n${body(valid)}`),
    ok(`${filler}\n## Reviewer\n<!-- ${filler}`),
    ok(`## Reviewer\n${filler}\n${valid}`),
    ok(`## Reviewer\n${filler}`),
    ok(`${"```\n".repeat(50_001)}## Reviewer\n${valid}`),
    ok("<!--".repeat(100_000)),
    ok(
      `## Reviewer\n${identity} ${`${link} `.repeat(50_000)}${"https://github.com/o/r/pull/9#issuecomment-1 ".repeat(50_000)}`,
    ),
  ];
  expect(await Promise.all(decideAll())).toEqual([true, false, true, false, false, false, true]);
  // `decideAll` is async: fastestMs times only its synchronous prefix (the parsing under test), not the lookups.
  expect(fastestMs(decideAll)).toBeLessThan(2000);
});

test("METRO-134 AC5(i)(ii) a session token, a #N or a link to another pull request fails without a lookup", async () => {
  for (const [reference, reason] of [
    [`${identity}, session: 2026-11-04-made-up-token`, "no link to a comment or review"],
    [`${identity}, session: r-123, disposition #35`, "no link to a comment or review"],
    [`${identity}, disposition https://github.com/o/r/pull/36#issuecomment-1`, "only to other"],
    [`${identity}, disposition https://github.com/o/other/pull/35#issuecomment-1`, "only to other"],
  ] as const) {
    const { result, requested } = await decide(body(reference));
    expect(result.ok).toBe(false);
    expect(result.reason).toContain(reason);
    expect(requested).toEqual([]);
  }
});

test("METRO-134 AC5(v)(vi) a Reviewed-head that is the head, or followed only by base merges, passes", async () => {
  const atHead = await decide(body(valid), code, recordWith(`Reviewed-head: ${HEAD}`));
  expect(atHead.result.ok).toBe(true);
  expect(atHead.result.reason).toContain("authenticity is not proven");
  expect(atHead.requested).toEqual(["record issuecomment 1", "commits"]);
  const merge1 = hex("3");
  const merge2 = hex("4");
  const merged = await decide(
    body(valid),
    code,
    {
      ...reviewedFirst,
      commits: [
        commit(FIRST, BASE),
        commit(merge1, FIRST, BASE_PARENT),
        commit(merge2, merge1, hex("f")),
      ],
      ancestors: [BASE_PARENT, hex("f")],
    },
    merge2,
  );
  expect(merged.result.ok).toBe(true);
  expect(merged.requested).toEqual([
    "record issuecomment 1",
    "commits",
    `ancestor ${BASE_PARENT}`,
    `ancestor ${hex("f")}`,
  ]);
});

test("METRO-134 AC5(iv) content after the reviewed commit fails: a commit, or a merge not of base commits", async () => {
  const merge1 = hex("3");
  const side = hex("5");
  for (const [commits, head] of [
    [linear, HEAD],
    [[commit(FIRST, BASE), commit(merge1, FIRST, BASE_PARENT), commit(HEAD, merge1)], HEAD],
    [[commit(FIRST, BASE), commit(merge1, FIRST, hex("9"))], merge1],
    [[commit(FIRST, BASE), commit(side, BASE), commit(merge1, side, FIRST)], merge1],
  ] as const) {
    const { result } = await decide(
      body(valid),
      code,
      { ...reviewedFirst, commits, ancestors: [BASE_PARENT, FIRST] },
      head,
    );
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("not merges of base commits only");
  }
});

test("METRO-134 a reviewed commit outside the pull request or off the head's line fails", async () => {
  const outside = await decide(body(valid), code, recordWith(`Reviewed-head: ${hex("9")}`));
  expect(outside.result.reason).toContain("not a commit of this pull request");
  const side = hex("5");
  const offLine = await decide(body(valid), code, {
    ...recordWith(`Reviewed-head: ${side}`),
    commits: [commit(FIRST, BASE), commit(side, BASE), commit(HEAD, FIRST)],
  });
  expect(offLine.result.ok).toBe(false);
  expect(offLine.result.reason).toContain("not an ancestor");
});

test("METRO-134 too many merges after the reviewed commit fail without checking them all", async () => {
  const chain: PrCommit[] = [commit(FIRST, BASE)];
  let previous = FIRST;
  for (let index = 1; index <= 21; index += 1) {
    const sha = index.toString(16).padStart(40, "a");
    chain.push(commit(sha, previous, BASE_PARENT));
    previous = sha;
  }
  const { result, requested } = await decide(
    body(valid),
    code,
    { ...reviewedFirst, commits: chain, ancestors: [BASE_PARENT] },
    previous,
  );
  expect(result.ok).toBe(false);
  expect(result.reason).toContain("Too many merge commits");
  expect(requested.filter((call) => call.startsWith("ancestor"))).toHaveLength(20);
});

test("METRO-134 a head GitHub does not list yet is re-read twice, 3 s apart, then fails", async () => {
  const lagging = await decide(body(valid), code, {
    ...reviewedFirst,
    commits: [commit(FIRST, BASE)],
  });
  expect(lagging.result.ok).toBe(false);
  expect(lagging.result.reason).toContain("Re-run the check");
  expect([lagging.reads, lagging.pauses]).toEqual([3, [3000, 3000]]);
  const second = await decide(body(valid), code, {
    ...recordWith(`Reviewed-head: ${HEAD}`),
    commitReads: [[commit(FIRST, BASE)], linear],
  });
  expect(second.result.ok).toBe(true);
  expect([second.reads, second.pauses]).toEqual([2, [3000]]);
});

test("METRO-134 a list at the 250 cap without the head fails at once as too many commits", async () => {
  const many = Array.from({ length: 250 }, (_, index) =>
    commit(index.toString(16).padStart(40, "d"), BASE),
  );
  const { result, pauses, reads } = await decide(body(valid), code, {
    ...recordWith(`Reviewed-head: ${many[0]?.sha}`),
    commits: many,
  });
  expect(result.ok).toBe(false);
  expect(result.reason).toContain("250 or more commits");
  expect([reads, pauses]).toEqual([1, []]);
});

test("METRO-134 every failed lookup fails closed with its status and no response text", async () => {
  for (const [fake, reason] of [
    [{ records: { "issuecomment-1": new LookupError(404) } }, "(HTTP 404)"],
    [{ commits: new LookupError(500) }, "Could not read the pull request commits (HTTP 500)"],
    [
      { ...reviewedFirst, commitReads: [[commit(FIRST, BASE)], new LookupError(502)] },
      "Could not read the pull request commits (HTTP 502)",
    ],
    [
      {
        ...reviewedFirst,
        commits: [commit(FIRST, BASE), commit(HEAD, FIRST, BASE_PARENT)],
        ancestors: new LookupError(502),
      },
      "Could not compare a merge parent with the base branch (HTTP 502)",
    ],
  ] as const) {
    const { result } = await decide(body(valid), code, fake);
    expect(result.ok).toBe(false);
    expect(result.reason).toContain(reason);
  }
  const broken = await decide(body(valid), code, {
    records: { "issuecomment-1": new Error("boom text") },
  });
  expect(broken.result.ok).toBe(false);
  expect(broken.result.reason).not.toContain("boom");
});

test("METRO-134 a record without exactly one well-formed Reviewed-head line fails", async () => {
  for (const [line, reason] of [
    ["All findings fixed or disproved.", 'no "Reviewed-head: <40-character commit SHA>" line'],
    [`see Reviewed-head: ${HEAD}`, 'no "Reviewed-head'],
    [`Reviewed-head: ${HEAD.toUpperCase().replaceAll("2", "A")}`, "malformed"],
    [`Reviewed-head: ${"a".repeat(39)}`, "malformed"],
    [`Reviewed-head:${HEAD}`, "malformed"],
    [`reviewed-head: ${HEAD}`, "malformed"],
    [`Reviewed-head: ${HEAD} `, "malformed"],
    [`Reviewed-head: ${HEAD}\nReviewed-head: nonsense`, "malformed"],
    [`Reviewed-head: ${FIRST}\nReviewed-head: ${HEAD}`, "conflicting"],
  ] as const) {
    const { result } = await decide(body(valid), code, recordWith(line));
    expect(result.ok, line).toBe(false);
    expect(result.reason).toContain(reason);
  }
  // Identical repeats and a line quoted in a code fence still count.
  for (const line of [
    `Reviewed-head: ${HEAD}\r\nnotes\r\nReviewed-head: ${HEAD}`,
    `\`\`\`\nReviewed-head: ${HEAD}\n\`\`\``,
  ])
    expect(await ok(body(valid), code, recordWith(line))).toBe(true);
});

test("METRO-134 a huge comment is refused unread and its text is never echoed", async () => {
  const secret = "SECRET-COMMENT-TEXT";
  const huge = await decide(
    body(valid),
    code,
    recordWith(`${secret}\n${"x".repeat(70_001)}\nReviewed-head: ${HEAD}`),
  );
  expect(huge.result.ok).toBe(false);
  expect(huge.result.reason).toContain("too large");
  expect(huge.result.reason).not.toContain(secret);
  const small = await decide(body(valid), code, recordWith(`${secret}\nReviewed-head: nope`));
  expect(small.result.reason).not.toContain(secret);
});

const review = (target: string): Fake => ({
  records: { "pullrequestreview-77": { body: `${DISPOSITIONS}Reviewed-head: ${HEAD}`, target } },
});
test("METRO-134 a comment or review that belongs to another pull request fails", async () => {
  for (const target of [
    "https://api.github.com/repos/o/r/issues/36",
    "https://api.github.com/repos/o/r/issues/135",
    "https://api.github.com/repos/o/other/issues/35",
    reviewTarget,
    "https://evil.example/repos/o/r/issues/35",
    "https://api.github.com/repos/O/R/issues/35",
    "https://api.github.com/repos/o/r/issues/35/",
  ]) {
    const { result } = await decide(
      body(valid),
      code,
      recordWith(`Reviewed-head: ${HEAD}`, target),
    );
    expect(result.ok, target).toBe(false);
    expect(result.reason).toContain("does not belong to this pull request");
  }
  const text = body(`${identity}, disposition https://github.com/O/R/pull/35#PullRequestReview-77`);
  expect(await ok(text, code, review(reviewTarget))).toBe(true);
  expect((await decide(text, code, review(issueTarget))).result.reason).toContain(
    "review does not belong",
  );
});

test("METRO-134 several links: one valid record is enough, a repeat is read once, extras are ignored", async () => {
  const links = [1, 2, 3, 4]
    .map((id) => `https://github.com/o/r/pull/35#issuecomment-${id}`)
    .join(" ");
  const good: RecordText = { body: `${DISPOSITIONS}Reviewed-head: ${HEAD}`, target: issueTarget };
  const bad = (text: string): RecordText => ({ body: text, target: issueTarget });
  const text = body(`${identity} ${links} ${links}`);
  const some = await decide(text, code, {
    records: { "issuecomment-1": bad("no line"), "issuecomment-2": good },
  });
  expect(some.result.ok).toBe(true);
  expect(some.requested.filter((call) => call.startsWith("record"))).toEqual([
    "record issuecomment 1",
    "record issuecomment 2",
  ]);
  // Only the first three distinct links count: a valid fourth does not rescue three bad ones.
  const none = await decide(text, code, {
    records: {
      "issuecomment-1": bad("a"),
      "issuecomment-2": bad("b"),
      "issuecomment-3": bad("c"),
      "issuecomment-4": good,
    },
  });
  expect(none.result.ok).toBe(false);
});

const sha = hex("a");
/** Read through a function so TypeScript does not narrow it to the value just assigned. */
function currentExit(): number | string | null | undefined {
  return process.exitCode;
}
const goodEnv = {
  BASE_SHA: sha,
  HEAD_SHA: sha,
  REPOSITORY: "o/r",
  PR_NUMBER: "35",
  PR_AUTHOR: "person",
  GH_TOKEN: "t",
  GITHUB_OUTPUT: "/dev/null",
};
const passing: Fake = { ...recordWith(`Reviewed-head: ${sha}`), commits: [commit(sha, BASE)] };
async function run(
  env: Record<string, string | undefined>,
  fake: Fake = passing,
  outputError?: Error,
) {
  const errors: string[] = [];
  const logs: string[] = [];
  const calls: string[][] = [];
  const pulls: unknown[] = [];
  const outputs: [string, string][] = [];
  const previous = process.exitCode;
  process.exitCode = 0;
  await reviewerRecordMain(env, {
    output: (name, value) => {
      if (outputError) throw outputError;
      outputs.push([name, value]);
    },
    changedPaths: (base, head) => {
      calls.push([base, head]);
      return code;
    },
    dependencyOnly: () => false,
    log: (m) => logs.push(m),
    error: (m) => errors.push(m),
    lookups: (pull, token) => {
      pulls.push([pull, token]);
      return fakeLookups(fake).lookups;
    },
    sleep: () => Promise.resolve(),
  });
  const exitCode = currentExit();
  process.exitCode = previous;
  return { errors, logs, exitCode, calls, pulls, outputs };
}

test("planning#211 the entry point reports pass, pending or fail with the reason; only fail exits 1", async () => {
  const pass = await run({ ...goodEnv, PR_BODY: body(valid) });
  expect(pass.exitCode ?? 0).toBe(0);
  expect(pass.calls).toEqual([[sha, sha]]);
  expect(pass.pulls).toEqual([[{ owner: "o", repo: "r", number: 35, base: sha }, "t"]]);
  expect(pass.outputs[0]).toEqual(["decision", "pass"]);
  expect(pass.outputs[1]?.[1]).toContain("bound to the reviewed head");
  const pending = await run({ ...goodEnv, PR_BODY: pendingBody() });
  expect(pending.exitCode ?? 0).toBe(0);
  expect(pending.errors).toEqual([]);
  expect(pending.outputs[0]).toEqual(["decision", "pending"]);
  for (const text of [body(valid), undefined]) {
    const fail = await run({ ...goodEnv, PR_BODY: text }, recordWith("no head line"));
    expect(fail.exitCode).toBe(1);
    expect(fail.outputs).toEqual([
      ["decision", "fail"],
      ["summary", (fail.errors[0] ?? "").slice(0, 140)],
    ]);
  }
});

test("planning#256 the summary fits a commit status description; the log keeps the full reason", async () => {
  const pending = await run({ ...goodEnv, PR_BODY: pendingBody() });
  const reason = pending.logs[0] ?? "";
  expect(reason.length).toBeGreaterThan(140);
  expect(pending.outputs[1]).toEqual(["summary", reason.slice(0, 140)]);
});

test("planning#211 no decision is reported when the output cannot be written", async () => {
  const result = await run({ ...goodEnv, PR_BODY: body(valid) }, passing, new Error("disk"));
  expect(result.exitCode).toBe(1);
  expect(result.errors).toEqual(["disk"]);
});

test("METRO-134 the entry point rejects missing or malformed settings before any git or GitHub call", async () => {
  for (const patch of [
    { BASE_SHA: "--output=x" },
    { BASE_SHA: undefined },
    { REPOSITORY: undefined },
    { REPOSITORY: "o/r/extra" },
    { REPOSITORY: "../x" },
    { PR_NUMBER: "0" },
    { PR_NUMBER: "35; id" },
    { PR_NUMBER: "1234567890" },
    { GH_TOKEN: "" },
    { GITHUB_OUTPUT: undefined },
    { PR_AUTHOR: undefined },
    { PR_AUTHOR: "a b" },
    { PR_AUTHOR: "renovate[bot]x" },
  ]) {
    const result = await run({ ...goodEnv, ...patch, PR_BODY: body(valid) });
    expect(result.exitCode, JSON.stringify(patch)).toBe(1);
    expect(result.calls).toEqual([]);
    expect(result.pulls).toEqual([]);
    expect(result.outputs).toEqual([]);
  }
});

test("METRO-134 the entry point reports a failed record and never prints the token or the body", async () => {
  const result = await run({
    ...goodEnv,
    GH_TOKEN: "tok-abc",
    PR_BODY: body(`${identity} session: r-1 so-made-up`),
  });
  expect(result.exitCode).toBe(1);
  const out = result.errors.join("\n");
  expect(out).not.toContain("tok-abc");
  expect(out).not.toContain("made-up");
});

test("METRO-134 the git subprocess never receives the GitHub token or GIT_* redirects", () => {
  expect(
    gitProcessEnv({
      GH_TOKEN: "secret",
      GITHUB_TOKEN: "secret",
      GIT_DIR: "x",
      PATH: "p",
      HOME: "h",
      EMPTY: undefined,
    }),
  ).toEqual({ PATH: "p", HOME: "h" });
  const previous = [process.env["GH_TOKEN"], process.env["GITHUB_TOKEN"]];
  process.env["GH_TOKEN"] = "secret-token-value";
  process.env["GITHUB_TOKEN"] = "secret-token-value";
  try {
    expect(gitProcessEnv()["GH_TOKEN"]).toBeUndefined();
    expect(gitProcessEnv()["GITHUB_TOKEN"]).toBeUndefined();
  } finally {
    if (previous[0] === undefined) delete process.env["GH_TOKEN"];
    else process.env["GH_TOKEN"] = previous[0];
    if (previous[1] === undefined) delete process.env["GITHUB_TOKEN"];
    else process.env["GITHUB_TOKEN"] = previous[1];
  }
});

test("METRO-36 a rename from code to docs lists both paths, so the deletion counts; a bad range fails", async () => {
  expect(() => gitChangedPaths(sha, sha)).toThrow("git diff failed");
  const dir = await mkdtemp(join(tmpdir(), "metro-rename-"));
  try {
    const git = (...args: string[]): string => {
      const result = Bun.spawnSync(["git", "-C", dir, ...args], { env: cleanGitEnv() });
      if (result.exitCode !== 0) throw new Error(result.stderr.toString());
      return result.stdout.toString().trim();
    };
    git("init", "-q");
    git("config", "user.email", "test@example.com");
    git("config", "user.name", "Test");
    git("config", "commit.gpgsign", "false");
    await mkdir(join(dir, "scripts"));
    await writeFile(join(dir, "scripts", "x.ts"), "export const answer = 42;\n".repeat(20));
    git("add", "scripts/x.ts");
    git("commit", "-q", "-m", "base");
    const base = git("rev-parse", "HEAD");
    await mkdir(join(dir, "docs"));
    git("mv", "scripts/x.ts", "docs/x.md");
    git("commit", "-q", "-m", "rename");
    const head = git("rev-parse", "HEAD");
    const paths = gitChangedPaths(base, head, dir);
    expect(new Set(paths)).toEqual(new Set(["docs/x.md", "scripts/x.ts"]));
    expect(isDocsOnly(paths)).toBe(false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 30000);

test("METRO-134 the default dependencies use real git, the console, fetch (stubbed) and the output file", async () => {
  const head = Bun.spawnSync(["git", "rev-parse", "HEAD"]).stdout.toString().trim();
  const out: string[] = [];
  const requests: string[] = [];
  const originalError = console.error;
  const originalFetch = globalThis.fetch;
  const previous = process.exitCode;
  console.error = (m: string) => void out.push(m);
  globalThis.fetch = Object.assign(
    (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      requests.push(`${init?.method ?? "GET"} ${url}`);
      return Promise.resolve(new Response("{}", { status: 404 }));
    },
    { preconnect: originalFetch.preconnect },
  );
  process.exitCode = 0;
  const dir = await mkdtemp(join(tmpdir(), "metro-output-"));
  const outputFile = join(dir, "output");
  try {
    await reviewerRecordMain({
      ...goodEnv,
      BASE_SHA: head,
      HEAD_SHA: head,
      GH_TOKEN: "tok-default",
      GITHUB_OUTPUT: outputFile,
      PR_BODY: body(valid),
    });
    expect(currentExit()).toBe(1);
    expect(out).toEqual([
      "Could not read the linked comment on this pull request (HTTP 404). Check that it exists (a deleted one fails).",
    ]);
    expect(requests).toEqual(["GET https://api.github.com/repos/o/r/issues/comments/1"]);
    const written = await readFile(outputFile, "utf8");
    expect(written).toStartWith("decision=fail\nsummary=");
    expect(written).not.toContain("tok-default");
  } finally {
    await rm(dir, { recursive: true, force: true });
    console.error = originalError;
    globalThis.fetch = originalFetch;
    process.exitCode = previous;
  }
});

const script = new URL("./reviewer-record.ts", import.meta.url).pathname.replace(
  /^\/([A-Za-z]:)/u,
  "$1",
);
test("METRO-36 the real CLI treats shell syntax in the body as data and still rejects it", () => {
  const evil = '## Reviewer\n$(touch pwned) `id` "; exit 0 #';
  const result = Bun.spawnSync(["node", script], {
    env: { ...process.env, ...goodEnv, PR_BODY: evil },
  });
  expect(result.exitCode).toBe(1);
});

const noBump = (): boolean => false;
const webBump = (path: string): boolean => path === "apps/web/package.json";
const manifest = (extra: Record<string, unknown>): string =>
  JSON.stringify({ name: "x", scripts: { check: "a" }, devDependencies: { a: "1.0.0" }, ...extra });

test("planning#226 the tier comes from the changed paths alone", () => {
  expect(reviewTier(["docs/a.md", "README.md"], noBump)).toBe("A");
  // planning#286: tests and test fixtures are Tier A, alone or with docs.
  for (const path of [
    "e2e/fare.e2e.ts",
    "e2e/ax-tree.ts",
    "apps/web/test-support/lazy.ts",
    "apps/web/src/features/fare/fare.test.tsx",
    "packages/core/src/geo/distance.test.ts",
  ])
    expect(reviewTier([path], noBump), path).toBe("A");
  expect(reviewTier(["e2e/fare.e2e.ts", "docs/a.md"], noBump)).toBe("A");
  for (const path of [
    "CLAUDE.md",
    "AGENTS.md",
    "docs/agents/AGENTS.md",
    "apps/api/src/app.ts",
    "packages/contracts/src/index.ts",
    "packages/core/src/stations/dataset.ts",
    ".github/workflows/quality.yml",
    ".claude/settings.json",
    ".claude/agents/independent-reviewer.md",
    "scripts/gates/links.ts",
    "scripts/gates/links.test.ts",
    "scripts/policy/hooks.test.ts",
    "scripts/lib/test-support.ts",
    "scripts/lib/test-support.test.ts",
    "scripts/build/image-size.ts",
    "scripts/build/image-size.test.ts",
    "scripts/smoke/smoke-port.ts",
    "scripts/windows/verify-metro-preparation.ps1",
    "scripts/README.md",
    "scripts/x.ts",
    "scripts/ci/reviewer-record.ts",
    "scripts/release/production.ts",
    "vitest.config.ts",
    ".dependency-cruiser.mts",
    ".oxlintrc.json",
    "knip.json",
    "tsconfig.base.json",
    "tsconfig.test.json",
    "hk.pkl",
    "mise.toml",
    "mise.lock",
    "bun.lock",
    "package.json",
    "e2e/../apps/api/src/app.ts",
    "apps/web/../../scripts/gates/x.test.ts",
    "e2e/a\\b.ts",
    "docs/a\\b.md",
  ])
    expect(reviewTier([path], noBump), path).toBe("C");
  expect(reviewTier([], noBump)).toBe("C");
});

test("planning#226 a dependency bump is Tier B only as bun.lock with a qualifying package.json", () => {
  expect(reviewTier(["apps/web/package.json", "bun.lock"], webBump)).toBe("B");
  expect(reviewTier(["apps/web/package.json", "bun.lock", "e2e/a.e2e.ts"], webBump)).toBe("B");
  expect(reviewTier(["bun.lock"], webBump)).toBe("C");
  expect(reviewTier(["apps/web/package.json"], webBump)).toBe("C");
  expect(reviewTier(["apps/api/package.json", "bun.lock"], webBump)).toBe("C");
  expect(reviewTier(["apps/web/package.json", "apps/api/package.json", "bun.lock"], webBump)).toBe(
    "C",
  );
});

test("planning#286 a dependency bump with tests or docs stays Tier B, never Tier A", () => {
  expect(reviewTier(["apps/web/package.json", "bun.lock", "docs/a.md"], webBump)).toBe("B");
  expect(reviewTier(["bun.lock", "e2e/a.e2e.ts"], webBump)).toBe("C");
});

test("planning#226 one Tier C path makes a mixed change Tier C", () => {
  for (const extra of [
    "apps/api/src/app.ts",
    "CLAUDE.md",
    "AGENTS.md",
    ".claude/settings.json",
    "scripts/gates/links.ts",
    "scripts/policy/coverage.test.ts",
    "scripts/lib/guards.ts",
  ])
    expect(reviewTier(["e2e/fare.e2e.ts", "docs/a.md", extra], noBump), extra).toBe("C");
});

test("planning#226 a manifest bump changes only dependency versions, to plain semver", () => {
  const bumped = (devDependencies: Record<string, unknown>) =>
    versionBumpOnly(manifest({}), manifest({ devDependencies }));
  for (const version of ["1.0.1", "^1.2.3", "~2.0.0", "3.0.0-beta.1"])
    expect(bumped({ a: version }), version).toBe(true);
  for (const version of [
    "file:../a",
    "link:a",
    "github:o/r",
    "git+https://example.com/a.git",
    "https://example.com/a.tgz",
    "workspace:*",
    "latest",
    ">=1.0.0",
    "1.0",
    1,
  ])
    expect(bumped({ a: version }), String(version)).toBe(false);
  expect(bumped({ a: "1.0.0", b: "1.0.0" })).toBe(false);
  expect(bumped({ b: "1.0.0" })).toBe(false);
  expect(bumped({})).toBe(false);
  expect(versionBumpOnly(manifest({}), manifest({}))).toBe(true);
  // An unchanged non-semver specifier is not a change.
  const workspace = manifest({ dependencies: { w: "workspace:*" } });
  expect(versionBumpOnly(workspace, workspace)).toBe(true);
  for (const after of [
    manifest({ scripts: { check: "true" } }),
    manifest({ trustedDependencies: ["a"] }),
    manifest({ packageManager: "bun@9" }),
    manifest({ overrides: { c: "3.0.0" } }),
    manifest({ dependencies: { b: "2.0.0" } }),
    manifest({ dependencies: [] }),
  ])
    expect(versionBumpOnly(manifest({}), after), after).toBe(false);
  expect(
    versionBumpOnly(
      manifest({ overrides: { c: "1.0.0" } }),
      manifest({ overrides: { c: "2.0.0" } }),
    ),
  ).toBe(false);
  expect(versionBumpOnly("{", "{")).toBe(false);
  expect(versionBumpOnly("[]", "[]")).toBe(false);
});

test("planning#226 git compares a manifest at the merge base and the head; a missing side is not a bump", async () => {
  const dir = await mkdtemp(join(tmpdir(), "metro-bump-"));
  try {
    const git = (...args: string[]): string => {
      const result = Bun.spawnSync(["git", "-C", dir, ...args], { env: cleanGitEnv() });
      if (result.exitCode !== 0) throw new Error(result.stderr.toString());
      return result.stdout.toString().trim();
    };
    const write = (text: Record<string, unknown>) =>
      writeFile(join(dir, "package.json"), JSON.stringify(text));
    git("init", "-q");
    git("config", "user.email", "test@example.com");
    git("config", "user.name", "Test");
    git("config", "commit.gpgsign", "false");
    await write({ name: "x", scripts: { check: "a" }, devDependencies: { a: "1.0.0" } });
    git("add", "package.json");
    git("commit", "-q", "-m", "base");
    const base = git("rev-parse", "HEAD");
    await write({ name: "x", scripts: { check: "a" }, devDependencies: { a: "1.0.1" } });
    git("commit", "-q", "-am", "bump");
    const bump = git("rev-parse", "HEAD");
    await write({ name: "x", scripts: { check: "true" }, devDependencies: { a: "1.0.1" } });
    git("commit", "-q", "-am", "scripts");
    const scripts = git("rev-parse", "HEAD");
    expect(gitVersionBumpOnly(base, bump, "package.json", dir)).toBe(true);
    expect(gitVersionBumpOnly(base, scripts, "package.json", dir)).toBe(false);
    expect(gitVersionBumpOnly(base, bump, "apps/web/package.json", dir)).toBe(false);
    expect(gitVersionBumpOnly(hex("9"), bump, "package.json", dir)).toBe(false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 30000);

const bumpRecord = (text: string): Fake => ({
  ...rawRecord(text),
  dependencyOnly: ["apps/web/package.json"],
});

test("planning#226 a Tier B record needs a Verdict: approve line, bound to the head", async () => {
  for (const text of [
    `Verdict: approve\nReviewed-head: ${HEAD}`,
    `Short pass.\r\nVerdict: approve\r\nReviewed-head: ${HEAD}\r\n`,
    `${DISPOSITIONS}Verdict: approve\nReviewed-head: ${HEAD}`,
    `**Verdict:** approve\nReviewed-head: ${HEAD}`,
    `**Verdict: approve**\nReviewed-head: ${HEAD}`,
    `  Verdict: approve\nReviewed-head: ${HEAD}`,
    `\t**Verdict:** approve\nReviewed-head: ${HEAD}`,
    `*Verdict:* approve\nReviewed-head: ${HEAD}`,
    `> - __Verdict:__ approve\nReviewed-head: ${HEAD}`,
    `1. _Verdict: approve_\nReviewed-head: ${HEAD}`,
    `+ Verdict: approve\nReviewed-head: ${HEAD}`,
  ]) {
    const { result } = await decide(body(valid), tierB, bumpRecord(text));
    expect(result.ok, text).toBe(true);
    expect(result.reason).toContain("Tier B");
  }
  for (const [text, reason] of [
    [`Reviewed-head: ${HEAD}`, 'needs a "Verdict: approve" line'],
    [`${DISPOSITIONS}Reviewed-head: ${HEAD}`, 'needs a "Verdict: approve" line'],
    [`Verdict: approved\nReviewed-head: ${HEAD}`, "not exactly"],
    [`Verdict: pending\nReviewed-head: ${HEAD}`, "not exactly"],
    [`Verdict: changes requested\nReviewed-head: ${HEAD}`, "not exactly"],
    [`Verdict: approve\nVerdict: TBD\nReviewed-head: ${HEAD}`, "not exactly"],
    [`Verdict: approve \nReviewed-head: ${HEAD}`, "not exactly"],
    [`**Verdict:** pending\nReviewed-head: ${HEAD}`, "not exactly"],
    [`Verdict: approve\n  **Verdict:** changes requested\nReviewed-head: ${HEAD}`, "not exactly"],
    ["Verdict: approve", "Reviewed-head"],
    [`Verdict: approve\nReviewed-head: ${hex("9")}`, "not a commit of this pull request"],
  ] as const) {
    const { result } = await decide(body(valid), tierB, bumpRecord(text));
    expect(result.ok, text).toBe(false);
    expect(result.reason, text).toContain(reason);
  }
  // The placeholder rejection still applies to the Reviewer section of a Tier B change.
  expect(
    await ok(
      body(`${identity} pending ${link}`),
      tierB,
      bumpRecord(`Verdict: approve\nReviewed-head: ${HEAD}`),
    ),
  ).toBe(false);
  expect(await ok(body("none (docs only)"), tierB)).toBe(false);
});

test("planning#226 a verdict hidden by a quote, list marker or emphasis still counts", async () => {
  for (const hidden of [
    "> Verdict: changes requested",
    ">> Verdict: changes requested",
    "- Verdict: changes requested",
    "* Verdict: changes requested",
    "+ Verdict: changes requested",
    "1. Verdict: changes requested",
    "12) Verdict: changes requested",
    "**Verdict:** changes requested",
    "__Verdict:__ changes requested",
    "_Verdict:_ changes requested",
    "> - **Verdict:** changes requested",
    "   *Verdict: changes requested*",
  ]) {
    const text = `Verdict: approve\n${hidden}\nReviewed-head: ${HEAD}`;
    const { result } = await decide(body(valid), tierB, bumpRecord(text));
    expect(result.ok, hidden).toBe(false);
    expect(result.reason, hidden).toContain("not exactly");
  }
  // Text that only mentions a verdict mid-line is not a verdict line.
  expect(
    await ok(
      body(valid),
      tierB,
      bumpRecord(`Verdict: approve\nSee the Verdict: line.\nReviewed-head: ${HEAD}`),
    ),
  ).toBe(true);
});

test("planning#226 every Dispositions line must be real text: none, -, TBC, n/a or a placeholder fail", async () => {
  for (const section of [
    "## Dispositions\n\nnone\n\n",
    "## Dispositions\n\n- None.\n\n",
    "## Dispositions\n\n-\n\n",
    "## Dispositions\n\n---\n\n",
    "## Dispositions\n\nTBC\n\n",
    "## Dispositions\n\n* n/a\n\n",
    "## Dispositions\n\n**N/A**\n\n",
    "## Dispositions\n\n- Minor: fixed in abc1234.\n- Important: TBD\n\n",
    "## Dispositions\n\n- Minor: fixed in abc1234.\n- none\n\n",
    "## Dispositions\n\n> pending\n\n",
  ]) {
    const decision = await decide(body(valid), code, rawRecord(`${section}Reviewed-head: ${HEAD}`));
    expect(decision.result.ok, section).toBe(false);
    expect(decision.result.reason, section).toContain("placeholder");
  }
  for (const section of [
    "## Dispositions\n\n### Critical\n\n### Important\n\n",
    "## Dispositions\n\n#### Minor\n\n\n",
    "## Dispositions\n\n- \n\n",
    "## Dispositions\n\n> \n\n",
  ]) {
    const decision = await decide(body(valid), code, rawRecord(`${section}Reviewed-head: ${HEAD}`));
    expect(decision.result.ok, section).toBe(false);
    expect(decision.result.reason, section).toContain("at least one line");
  }
  for (const section of [
    "## Dispositions\n\n### Minor\n\n- fixed in abc1234.\n\n",
    "## Dispositions\n\nNo findings, so no dispositions.\n\n",
    "## Dispositions\n\n- Minor: none of the cited lines remain; fixed in abc1234.\n\n",
  ])
    expect(
      await ok(body(valid), code, rawRecord(`${section}Reviewed-head: ${HEAD}`)),
      section,
    ).toBe(true);
});

test("planning#286 a clean review is written None: no findings.; a bare None or a None: placeholder still fails", async () => {
  for (const line of ["None: no findings.", "- None: no findings", "**None:** no findings."]) {
    const section = `## Dispositions\n\n${line}\n\n`;
    expect(await ok(body(valid), code, rawRecord(`${section}Reviewed-head: ${HEAD}`)), line).toBe(
      true,
    );
  }
  for (const line of ["None", "None.", "None: TBD", "None: pending", "None: no findings yet"]) {
    const section = `## Dispositions\n\n${line}\n\n`;
    const decision = await decide(body(valid), code, rawRecord(`${section}Reviewed-head: ${HEAD}`));
    expect(decision.result.ok, line).toBe(false);
    expect(decision.result.reason, line).toContain("placeholder");
  }
});

const decideSection = (section: string) =>
  decide(body(valid), code, rawRecord(`## Dispositions\n\n${section}\n\nReviewed-head: ${HEAD}`));

test("planning#226 a Dispositions line fails only when the whole line is a placeholder; prose passes", async () => {
  for (const prose of [
    "- Minor: post-review added a placeholder Dispositions section; fixed in abc1234.",
    "- Important: pending review of the fixture; accepted by the owner.",
    "None of the findings apply to this head; disproved with the test output.",
    "- Minor: the TBD note in the guide is fixed in abc1234.",
    "Pending review of X.",
    "Fixed: the n/a branch now fails closed.",
  ]) {
    const { result } = await decideSection(prose);
    expect(result.ok, prose).toBe(true);
  }
  for (const placeholder of [
    "TBD",
    "- none.",
    "pending",
    "**TODO**",
    "placeholder",
    "None yet.",
    "to be done",
    "to be filled",
    "- Minor: fixed in abc1234.\n- Critical: pending",
    "Pending: record one disposition per finding.",
    "- Important (scope): TBD.",
  ]) {
    const { result } = await decideSection(placeholder);
    expect(result.ok, placeholder).toBe(false);
    expect(result.reason, placeholder).toContain("placeholder");
  }
});

test("planning#226 a Dispositions section quoted in a code fence or a blockquote does not count", async () => {
  for (const quoted of [
    "```\n## Dispositions\n\n- fixed\n```\n\n",
    "~~~md\n## Dispositions\nfixed\n~~~\n\n",
    "> ## Dispositions\n> - fixed\n\n",
  ]) {
    const decision = await decide(
      body(valid),
      code,
      rawRecord(`Report.\n\n${quoted}Reviewed-head: ${HEAD}`),
    );
    expect(decision.result.ok, quoted).toBe(false);
    expect(decision.result.reason, quoted).toContain("at least one line");
  }
});

test("planning#226 a Tier C record needs a Dispositions section with real content; a Tier B shape fails", async () => {
  const short = rawRecord(`Verdict: approve\nReviewed-head: ${HEAD}`);
  const { result } = await decide(body(valid), code, short);
  expect(result.ok).toBe(false);
  expect(result.reason).toContain("Tier C");
  expect(
    (await decide(body(valid), ["e2e/fare.e2e.ts", "apps/api/src/app.ts"], short)).result.ok,
  ).toBe(false);
  const full = await decide(body(valid), code, recordWith(`Reviewed-head: ${HEAD}`));
  expect(full.result.ok).toBe(true);
  expect(full.result.reason).toContain("Tier C");
  for (const [section, reason] of [
    ["## Dispositions\n\n", "at least one line"],
    ["## Dispositions\n\n<!-- fixed -->\n\n", "at least one line"],
    ["## Dispositions\n## Next\nfixed\n\n", "at least one line"],
    ["## Dispositions of findings\n\nfixed\n\n", "at least one line"],
    ["## Dispositions\n\nPending: record one disposition per finding.\n\n", "placeholder"],
    ["### Dispositions\n\n- Minor: TBD\n\n", "placeholder"],
    ["## Dispositions\n\nto be added\n\n", "placeholder"],
  ] as const) {
    const decision = await decide(body(valid), code, rawRecord(`${section}Reviewed-head: ${HEAD}`));
    expect(decision.result.ok, section).toBe(false);
    expect(decision.result.reason, section).toContain(reason);
  }
  for (const section of [
    "## Dispositions\n\n- Minor: fixed in abc1234.\n\n",
    "# dispositions #\nAccepted: the owner keeps the wording.\n",
  ])
    expect(
      await ok(body(valid), code, rawRecord(`${section}Reviewed-head: ${HEAD}`)),
      section,
    ).toBe(true);
});

test("planning#226 a label or body claim cannot lower the tier", async () => {
  const short = rawRecord(`Verdict: approve\nReviewed-head: ${HEAD}`);
  for (const claim of [
    "Tier: B",
    "Tier A (docs only)",
    "Labels: tier-b, dependencies, renovate",
    "Renovate dependency bump; tests only",
  ]) {
    const text = `## Tier\n\n${claim}\n\n${body(valid)}`;
    expect(await ok(text, code, short), claim).toBe(false);
    expect(
      await ok(`## Ticket\n\n${claim}\n\n## Reviewer\n\nnone (docs only)\n`, code),
      claim,
    ).toBe(false);
  }
});

test("METRO-36 a heading of the same or a higher level ends the section", () => {
  expect(readReviewerValue(`### Reviewer\nabc\n### Next\ndef`)).toBe("abc");
  expect(readReviewerValue(`### Reviewer\nabc\n## Next\ndef`)).toBe("abc");
  expect(readReviewerValue(`## Reviewer\nabc\n# Next\ndef`)).toBe("abc");
});

/** A Renovate body after its next run: the footer is back to `pending` (planning#286). */
const renovateBody =
  "This PR contains the following updates:\n\n---\n\n## Ticket\n\n- Ticket ID: metro-station-finder/planning#289\n- Closes ticket: no\n\n## Reviewer\n\npending\n\n## Review disposition\n\nIn the linked review record.\n<!--renovate-debug:abc-->";
const actionBump = [".github/workflows/dependency-review.yml"];
const ownerComment = (text: string): Fake => ({
  author: "renovate[bot]",
  ownerRecords: ["7"],
  records: { "issuecomment-7": { body: text, target: issueTarget } },
});

test("planning#286 a Renovate pull request passes on an owner comment bound to the head after Renovate rewrites the body", async () => {
  const { result, requested } = await decide(
    renovateBody,
    actionBump,
    ownerComment(`${DISPOSITIONS}Reviewed-head: ${HEAD}`),
  );
  expect(result.ok).toBe(true);
  expect(result.reason).toContain("owner comment");
  expect(requested).toContain("owner comments");
  // A dependency bump (Tier B) takes the short shape from the comment too.
  const bump = await decide(renovateBody, tierB, {
    ...ownerComment(`Verdict: approve\nReviewed-head: ${HEAD}`),
    dependencyOnly: ["apps/web/package.json"],
  });
  expect(bump.result.ok).toBe(true);
});

test("planning#286 a stale, misshapen or missing owner comment leaves a rewritten Renovate body pending", async () => {
  for (const fake of [
    ownerComment(`${DISPOSITIONS}Reviewed-head: ${hex("9")}`),
    // FIRST is followed by a content commit, so the comment no longer binds to the head.
    { ...ownerComment(`${DISPOSITIONS}Reviewed-head: ${FIRST}`), commits: linear },
    ownerComment(`Verdict: approve\nReviewed-head: ${HEAD}`),
    { author: "renovate[bot]", ownerRecords: [] },
  ]) {
    const { result } = await decide(renovateBody, actionBump, fake);
    expect(result.ok, JSON.stringify(fake)).toBe(false);
    expect(result.pending, JSON.stringify(fake)).toBe(true);
  }
  const broken = await decide(renovateBody, actionBump, {
    author: "renovate[bot]",
    ownerRecords: new LookupError(502),
  });
  expect(broken.result.ok).toBe(false);
  expect(broken.result.pending).toBeUndefined();
  expect(broken.result.reason).toContain("HTTP 502");
});

test("planning#286 only a renovate[bot] pull request touching Renovate's files may use a comment; others stay pending", async () => {
  const bound = `${DISPOSITIONS}Reviewed-head: ${HEAD}`;
  for (const [author, paths] of [
    ["person", actionBump],
    ["tashfiqul-islam", actionBump],
    ["dependabot[bot]", actionBump],
    ["Renovate[bot]", actionBump],
    ["renovate[bot]", ["apps/api/src/app.ts"]],
    ["renovate[bot]", [...actionBump, "scripts/ci/reviewer-record.ts"]],
    ["renovate[bot]", [".github/workflows/../../scripts/x.yml"]],
  ] as const) {
    const { result, requested } = await decide(renovateBody, paths, {
      ...ownerComment(bound),
      author,
    });
    expect(result.ok, `${author} ${paths.join(",")}`).toBe(false);
    expect(result.pending, `${author} ${paths.join(",")}`).toBe(true);
    expect(requested).not.toContain("owner comments");
  }
});

test("planning#286 isRenovateUpdate accepts only renovate[bot] and the files Renovate manages", () => {
  const paths = [
    "bun.lock",
    "package.json",
    "apps/web/package.json",
    "packages/core/package.json",
    "mise.toml",
    "mise.lock",
    "hk.pkl",
    ".github/workflows/quality.yml",
  ];
  expect(isRenovateUpdate("renovate[bot]", paths)).toBe(true);
  expect(isRenovateUpdate("renovate[bot]", [])).toBe(false);
  expect(isRenovateUpdate("renovate", paths)).toBe(false);
  for (const path of [
    ".github/renovate.json5",
    ".github/workflows/x/y.yml",
    "apps/web/src/main.tsx",
    "scripts/ci/reviewer-record.ts",
    "apps\\web\\package.json",
  ])
    expect(isRenovateUpdate("renovate[bot]", [path]), path).toBe(false);
});

test("planning#286 a test file that carries a gate is Tier C, alone, with docs or with tests", () => {
  for (const path of [
    "e2e/fixtures.ts",
    "e2e/maps-stub.ts",
    "e2e/keyboard.ts",
    "e2e/stylesheets.ts",
    "e2e/headers.e2e.ts",
    "e2e/accessibility.e2e.ts",
    "e2e/web-vitals-lab.e2e.ts",
    "apps/web/test-support/console-guard.ts",
    "apps/web/vitest.setup.ts",
  ]) {
    expect(reviewTier([path], noBump), path).toBe("C");
    expect(reviewTier(["docs/a.md", "e2e/fare.e2e.ts", path], noBump), path).toBe("C");
  }
  // Neighbouring tests stay Tier A.
  expect(reviewTier(["e2e/fare.e2e.ts", "apps/web/src/console-guard.test.tsx"], noBump)).toBe("A");
});

test("planning#286 deleting a gate test file is Tier C: the deleted path is in the change", async () => {
  const dir = await mkdtemp(join(tmpdir(), "metro-gate-delete-"));
  try {
    const git = (...args: string[]): string => {
      const result = Bun.spawnSync(["git", "-C", dir, ...args], { env: cleanGitEnv() });
      if (result.exitCode !== 0) throw new Error(result.stderr.toString());
      return result.stdout.toString().trim();
    };
    git("init", "-q");
    git("config", "user.email", "test@example.com");
    git("config", "user.name", "Test");
    git("config", "commit.gpgsign", "false");
    await mkdir(join(dir, "e2e"));
    await writeFile(join(dir, "e2e", "fixtures.ts"), "export const guard = true;\n");
    await writeFile(join(dir, "e2e", "fare.e2e.ts"), "export const fare = 1;\n");
    git("add", ".");
    git("commit", "-q", "-m", "base");
    const base = git("rev-parse", "HEAD");
    git("rm", "-q", "e2e/fixtures.ts");
    await writeFile(join(dir, "e2e", "fare.e2e.ts"), "export const fare = 2;\n");
    git("add", ".");
    git("commit", "-q", "-m", "delete the guard");
    const paths = gitChangedPaths(base, git("rev-parse", "HEAD"), dir);
    expect(new Set(paths)).toEqual(new Set(["e2e/fare.e2e.ts", "e2e/fixtures.ts"]));
    expect(reviewTier(paths, noBump)).toBe("C");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 30000);

test("planning#286 a severity label or finding id cannot hide a placeholder; a real disposition behind one passes", async () => {
  for (const line of [
    "Important: None: TBD",
    "F1: TBD",
    "- M2: pending",
    "I1: None",
    "Minor: F3: n/a",
    "**F1:** TBD.",
    "Finding 1: TBD",
    "F-1: TBD",
    "I1 (Important): TBD",
    "#2: TBD",
    "finding 12 (minor): pending",
  ]) {
    const { result } = await decideSection(line);
    expect(result.ok, line).toBe(false);
    expect(result.reason, line).toContain("placeholder");
  }
  for (const line of [
    "F1: fixed — the guard now rejects the label form",
    "I1 (Important): fixed — the label is stripped first",
    "Finding 1: disproved by the test output",
    "I1: fixed in abc1234",
    "Important: disproved by the test output",
    "None: no findings.",
    "M2: None: no findings.",
  ])
    expect((await decideSection(line)).result.ok, line).toBe(true);
});
