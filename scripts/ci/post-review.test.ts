import { withFakeGh } from "../lib/fake-gh";
import { isRecord } from "../lib/guards";
import {
  buildComment,
  editBody,
  editBodyMain,
  postReview,
  reportShapeFailure,
  PostReviewError,
  postReviewMain,
  realGh,
  rewriteReviewerSection,
  type Gh,
} from "./post-review";
import { evaluateReviewer } from "./reviewer-record";

const HEAD = "a".repeat(40);
const MOVED = "b".repeat(40);
const URL = "https://github.com/o/r/pull/7";
const COMMENT = `${URL}#issuecomment-555`;
const AGENT = "independent-reviewer";
const REPORT = "## Findings\n\nMinor: x.\n\n## Dispositions\n\n- Minor: fixed in abc1234.\n";
const SIGNATURE = "\n🤖 Generated with [Claude Code](https://claude.com/claude-code)\n";
const PENDING = `## Ticket\n\n- Ticket ID: metro-station-finder/planning#202\n\n## Checks run\n\n- bun run check: pass\n\n## Reviewer pending\n\nPending: the coordinator posts the record.\n\n## Review disposition\n\nnone\n${SIGNATURE}`;

interface Fake {
  body: string;
  head: string;
  /** Changed paths `gh pr view` lists; product code (Tier C) unless set. */
  files?: readonly string[];
  /** Head returned by the reads after the comment is posted. */
  headAfterComment?: string;
}
/** The `body` of a JSON request that the fake received. */
function bodyOf(json: string): string {
  const parsed: unknown = JSON.parse(json);
  if (!isRecord(parsed) || typeof parsed["body"] !== "string") throw new Error("no body");
  return parsed["body"];
}
interface Write {
  readonly what: string;
  readonly input: string;
}

/** A gh stand-in holding one pull request; records every call and what was written. */
function fakeGh(fake: Fake) {
  const calls: string[] = [];
  const writes: Write[] = [];
  let posted = false;
  const gh: Gh = (args, input) => {
    const key = args.join(" ");
    calls.push(key);
    if (key === "pr view 7 --json body,files,headRefOid,state,url") {
      const head =
        posted && fake.headAfterComment !== undefined ? fake.headAfterComment : fake.head;
      const files = (fake.files ?? ["apps/api/src/app.ts"]).map((path) => ({ path }));
      return JSON.stringify({ body: fake.body, files, headRefOid: head, state: "OPEN", url: URL });
    }
    if (key === "api --method POST repos/o/r/issues/7/comments --input -") {
      posted = true;
      writes.push({ what: "comment", input: input ?? "" });
      return JSON.stringify({ html_url: COMMENT });
    }
    if (key === "api --method PATCH repos/o/r/pulls/7 --input -") {
      fake.body = bodyOf(input ?? "");
      writes.push({ what: "body", input: input ?? "" });
      return JSON.stringify({ body: fake.body });
    }
    throw new Error(`unexpected gh call: ${key}`);
  };
  return { gh, calls, writes };
}

const commentText = (writes: readonly Write[]): string =>
  bodyOf(writes.find((w) => w.what === "comment")?.input ?? "");

test("planning#202 AC1 posts the report with the head line, links it from the Reviewer section and passes the record check", async () => {
  const fake: Fake = { body: PENDING, head: HEAD };
  const { gh, writes } = fakeGh(fake);
  postReview(gh, 7, HEAD, REPORT, AGENT);
  const comment = commentText(writes);
  expect(comment).toContain(REPORT.trimEnd());
  expect(comment.split("\n")).toContain(`Reviewed-head: ${HEAD}`);
  expect(comment).not.toContain("Pending");
  expect(fake.body).toContain(`## Reviewer\n\n${AGENT}`);
  expect(fake.body).toContain(COMMENT);
  expect(fake.body).not.toContain("## Reviewer pending");
  // Every other byte, including the final attribution line, is untouched.
  expect(fake.body.startsWith(PENDING.slice(0, PENDING.indexOf("## Reviewer pending")))).toBe(true);
  expect(fake.body.endsWith(`## Review disposition\n\nnone\n${SIGNATURE}`)).toBe(true);
  // The rewritten body and the comment pass the Reviewer record check.
  const result = await evaluateReviewer(fake.body, ["scripts/ci/post-review.ts"], {
    owner: "o",
    repo: "r",
    number: 7,
    head: HEAD,
    author: "person",
    dependencyOnly: () => false,
    sleep: () => Promise.resolve(),
    lookups: {
      record: () =>
        Promise.resolve({
          body: commentText(writes),
          target: "https://api.github.com/repos/o/r/issues/7",
        }),
      commits: () => Promise.resolve([{ sha: HEAD, parents: [] }]),
      isBaseAncestor: () => Promise.resolve(true),
      ownerRecordIds: () => Promise.resolve([]),
    },
  });
  expect(result.ok).toBe(true);
});

test("planning#226 the comment is the report and the head line, with no placeholder section", () => {
  expect(buildComment("## Findings\n\nnone\n", HEAD)).toBe(
    `## Findings\n\nnone\n\nReviewed-head: ${HEAD}\n`,
  );
});

test("planning#226 a Tier C report without real dispositions is refused before anything is posted", () => {
  for (const report of [
    "## Findings\n\nnone\n",
    "## Findings\n\nnone\n\n## Dispositions\n\n",
    "## Dispositions\n\nPending: record one disposition per finding.\n",
    "## Dispositions\n\n<!-- fixed -->\n",
    "## Dispositions\n\nTBD\n",
    "Verdict: approve\n",
  ]) {
    const { gh, calls, writes } = fakeGh({ body: PENDING, head: HEAD });
    expect(() => postReview(gh, 7, HEAD, report, AGENT), report).toThrow("Tier C");
    expect(writes).toEqual([]);
    expect(calls).toEqual(["pr view 7 --json body,files,headRefOid,state,url"]);
  }
});

test("planning#226 a Tier B report may carry a Verdict: approve line instead of dispositions", () => {
  const tierB = ["e2e/fare.e2e.ts"];
  const fake: Fake = { body: PENDING, head: HEAD, files: tierB };
  const { gh, writes } = fakeGh(fake);
  postReview(gh, 7, HEAD, "## Findings\n\nnone\n\n**Verdict:** approve\n", AGENT);
  expect(commentText(writes)).toContain("**Verdict:** approve");
  expect(reportShapeFailure("Verdict: approve", tierB)).toBe("");
  expect(reportShapeFailure("## Dispositions\n\n- fixed\n", tierB)).toBe("");
  for (const report of [
    "## Findings\n\nnone\n",
    "Verdict: pending",
    "Verdict: approve\nVerdict: no",
  ])
    expect(reportShapeFailure(report, tierB), report).toContain('"Verdict: approve"');
  // A list at the gh cap may be partial, so it is treated as Tier C.
  const many = Array.from({ length: 100 }, (_, index) => `e2e/t${index}.e2e.ts`);
  expect(reportShapeFailure("Verdict: approve", many)).toContain("Tier C");
  expect(reportShapeFailure("Verdict: approve", many.slice(1))).toBe("");
  expect(reportShapeFailure("Verdict: approve", ["e2e/a.e2e.ts", "CLAUDE.md"])).toContain("Tier C");
});

test("planning#202 an existing Reviewer section is replaced too, and CRLF line endings are kept", () => {
  const body =
    "## Ticket\r\n\r\nx\r\n\r\n## Reviewer\r\n\r\n<!-- the template comment -->\r\n\r\n## Checks run\r\n\r\ny\r\n";
  expect(rewriteReviewerSection(body, "agent: link")).toBe(
    "## Ticket\r\n\r\nx\r\n\r\n## Reviewer\r\n\r\nagent: link\r\n\r\n## Checks run\r\n\r\ny\r\n",
  );
});

test("planning#202 headings inside code fences and HTML comments are not sections", () => {
  const body =
    "```\n## Reviewer\n```\n\n<!--\n## Reviewer pending\n-->\n\n## Reviewer pending\n\nwait\n";
  expect(rewriteReviewerSection(body, "agent: link")).toBe(
    "```\n## Reviewer\n```\n\n<!--\n## Reviewer pending\n-->\n\n## Reviewer\n\nagent: link\n",
  );
});

test("planning#202 refuses a body without a Reviewer section, or with two, before any write", () => {
  for (const body of ["", "## Ticket\n\nx\n", "## Reviewer\n\na\n\n## Reviewer pending\n\nb\n"]) {
    const fake: Fake = { body, head: HEAD };
    const { gh, writes } = fakeGh(fake);
    expect(() => postReview(gh, 7, HEAD, REPORT, AGENT)).toThrow("Reviewer section");
    expect(writes).toEqual([]);
    expect(fake.body).toBe(body);
  }
});

test("planning#202 never produces an empty body", () => {
  expect(() => rewriteReviewerSection("", "x")).toThrow("no Reviewer section");
  expect(() => rewriteReviewerSection("## Reviewer pending\n", "  \n")).toThrow("empty");
  // Text GitHub would hide cannot stand in for the record.
  expect(() => rewriteReviewerSection("## Reviewer pending\n", "<!-- x -->")).toThrow("read back");
});

test("planning#202 refuses a bad report, agent, number or reviewed head before calling gh", () => {
  const { gh, calls } = fakeGh({ body: PENDING, head: HEAD });
  for (const [number, head, report, agent, message] of [
    [7, HEAD, `x\nReviewed-head: ${MOVED}\n`, AGENT, "Reviewed-head"],
    [7, HEAD, "  \n", AGENT, "empty"],
    [7, HEAD, "x".repeat(60_001), AGENT, "too large"],
    [7, HEAD, REPORT, "a\nb", "agent"],
    [0, HEAD, REPORT, AGENT, "pull request number"],
    [7, HEAD.toUpperCase(), REPORT, AGENT, "40 lowercase"],
    [7, `${HEAD}0`, REPORT, AGENT, "40 lowercase"],
  ] as const)
    expect(() => postReview(gh, number, head, report, agent)).toThrow(message);
  expect(calls).toEqual([]);
});

test("planning#202 a head that moves after the comment is posted leaves the body untouched", () => {
  const fake: Fake = { body: PENDING, head: HEAD, headAfterComment: MOVED };
  const { gh, writes } = fakeGh(fake);
  expect(() => postReview(gh, 7, HEAD, REPORT, AGENT)).toThrow(COMMENT);
  expect(writes.map((w) => w.what)).toEqual(["comment"]);
  expect(fake.body).toBe(PENDING);
});

test("planning#202 the command reads the report file and exits non-zero with a fixed message", () => {
  const out: string[] = [];
  const errors: string[] = [];
  const fake: Fake = { body: PENDING, head: HEAD };
  const deps = {
    gh: fakeGh(fake).gh,
    readFile: () => REPORT,
    log: (m: string) => out.push(m),
    error: (m: string) => errors.push(m),
  };
  expect(postReviewMain(["7", HEAD, "report.md", AGENT], deps)).toBe(0);
  expect(out.join("\n")).toContain(COMMENT);
  expect(postReviewMain(["7", HEAD, "report.md"], deps)).toBe(1);
  expect(errors.at(-1)).toContain("Usage");
  expect(postReviewMain(["x", HEAD, "r.md", AGENT], deps)).toBe(1);
  expect(errors.at(-1)).toBe("Invalid pull request number.");
  const unreadable = {
    ...deps,
    readFile: (): string => {
      throw new Error("ENOENT secret/path");
    },
  };
  expect(postReviewMain(["7", HEAD, "r.md", AGENT], unreadable)).toBe(1);
  expect(errors.at(-1)).toBe("The report file cannot be read.");
  const broken = {
    ...deps,
    gh: () => {
      throw new Error("secret gh text");
    },
  };
  expect(postReviewMain(["7", HEAD, "report.md", AGENT], broken)).toBe(1);
  expect(errors.at(-1)).not.toContain("secret");
});

test("planning#202 the real gh runner returns stdout and turns a failure into a fixed message", async () => {
  await withFakeGh(() => {
    expect(realGh(["pr", "view"], "in")).toContain("pr view");
    process.env["FAKE_GH"] = "fail";
    expect(() => realGh(["pr", "view"])).toThrow("gh pr failed (exit 4)");
    expect(() => realGh([])).toThrow(PostReviewError);
  });
});

test("planning#202 a pull request that is not open, unreadable or oddly shaped stops before any write", () => {
  const answers = [
    "not json",
    "[]",
    JSON.stringify({
      body: "x",
      headRefOid: HEAD,
      state: "OPEN",
      url: "https://github.com/o/r/pull/8",
    }),
    JSON.stringify({ body: "x", headRefOid: "short", state: "OPEN", url: URL }),
    JSON.stringify({ body: "x", headRefOid: HEAD, state: "OPEN", url: URL }),
    JSON.stringify({ body: "x", files: [{ path: 1 }], headRefOid: HEAD, state: "OPEN", url: URL }),
    JSON.stringify({ body: "x", files: [{}], headRefOid: HEAD, state: "OPEN", url: URL }),
    JSON.stringify({ body: PENDING, headRefOid: HEAD, state: "MERGED", url: URL }),
  ];
  for (const answer of answers) {
    const gh: Gh = () => answer;
    expect(() => postReview(gh, 7, HEAD, REPORT, AGENT)).toThrow(PostReviewError);
  }
});

test("planning#202 a post answer that is not JSON, has no link or has a foreign link is an error", () => {
  for (const answer of [
    "nope",
    "{}",
    JSON.stringify({ html_url: "https://github.com/x/y/pull/7#issuecomment-1" }),
  ]) {
    const fake: Fake = { body: PENDING, head: HEAD };
    const inner = fakeGh(fake).gh;
    const gh: Gh = (args, input) => (args.includes("POST") ? answer : inner(args, input));
    expect(() => postReview(gh, 7, HEAD, REPORT, AGENT)).toThrow(PostReviewError);
    expect(fake.body).toBe(PENDING);
  }
});

test("planning#202 a body update that is not confirmed is an error that names the comment", () => {
  for (const answer of ["nope", "{}", JSON.stringify({ body: "something else" })]) {
    const inner = fakeGh({ body: PENDING, head: HEAD }).gh;
    const gh: Gh = (args, input) => (args.includes("PATCH") ? answer : inner(args, input));
    expect(() => postReview(gh, 7, HEAD, REPORT, AGENT)).toThrow(COMMENT);
  }
});

test("planning#202 refuses a reviewed head that is not the current head, with nothing posted", () => {
  const fake: Fake = { body: PENDING, head: MOVED };
  const { gh, writes } = fakeGh(fake);
  expect(() => postReview(gh, 7, HEAD, REPORT, AGENT)).toThrow("not the current pull request head");
  expect(writes).toEqual([]);
  expect(fake.body).toBe(PENDING);
});

test("planning#202 the Reviewer section stops before a trailing attribution line, whatever its position", () => {
  const link = "agent: link";
  const mark = "🤖 Generated with [Claude Code](https://claude.com/claude-code)";
  const shapes = [
    // Reviewer pending is the last heading, then the attribution.
    [
      `## Ticket\n\nx\n\n## Reviewer pending\n\nwait\n\n${mark}\n`,
      `## Ticket\n\nx\n\n## Reviewer\n\n${link}\n\n${mark}\n`,
    ],
    // No blank line before the attribution, and no final newline.
    [`## Reviewer\n\nwait\n${mark}`, `## Reviewer\n\n${link}\n${mark}`],
    // An attribution followed by more text is still kept, as is text after a later heading.
    [`## Reviewer\n\nwait\n\n${mark}\n\nafter\n`, `## Reviewer\n\n${link}\n\n${mark}\n\nafter\n`],
  ] as const;
  for (const [body, expected] of shapes) {
    expect(rewriteReviewerSection(body, link)).toBe(expected);
    const crlf = body.replaceAll("\n", "\r\n");
    expect(rewriteReviewerSection(crlf, link)).toBe(expected.replaceAll("\n", "\r\n"));
  }
});

test("planning#248 a body edit from a stale copy keeps the posted Reviewer record (the PR #249 sequence)", () => {
  const fake: Fake = { body: PENDING, head: HEAD };
  const { gh, writes } = fakeGh(fake);
  postReview(gh, 7, HEAD, REPORT, AGENT);
  const recorded = fake.body;
  // The stale copy: the body as it was before the record, with new results added.
  const stale = PENDING.replace(
    "- bun run check: pass",
    "- bun run check: pass\n- smoke 20 times: pass",
  );
  expect(editBody(gh, 7, stale)).toBe("the Reviewer record kept");
  expect(fake.body).toBe(
    rewriteReviewerSection(
      stale,
      `${AGENT} (independent review of head ${HEAD.slice(0, 12)}): ${COMMENT}`,
    ),
  );
  expect(fake.body).toContain("- smoke 20 times: pass");
  expect(fake.body).not.toContain("Reviewer pending");
  expect(fake.body).toContain(
    recorded.slice(recorded.indexOf("## Reviewer"), recorded.indexOf("## Review disposition")),
  );
  expect(writes.map((w) => w.what)).toEqual(["comment", "body", "body"]);
});

test("planning#286 a template body whose Reviewer section says pending is not a record of its own", () => {
  const template = PENDING.replace(
    "## Reviewer pending\n\nPending: the coordinator posts the record.",
    "## Reviewer\n\npending",
  );
  const fake: Fake = { body: template, head: HEAD };
  const { gh } = fakeGh(fake);
  postReview(gh, 7, HEAD, REPORT, AGENT);
  const recorded = fake.body;
  expect(recorded).not.toMatch(/^pending$/mu);
  // A later edit from the pending template keeps the posted record instead of refusing.
  expect(editBody(gh, 7, template)).toBe("the Reviewer record kept");
  expect(fake.body).toBe(recorded);
});

test("planning#248 a body edit before any record writes the body as given", () => {
  const fake: Fake = { body: PENDING, head: HEAD };
  const { gh } = fakeGh(fake);
  const next = PENDING.replace("none\n", "none yet, see below\n");
  expect(editBody(gh, 7, next)).toBe("no Reviewer record yet");
  expect(fake.body).toBe(next);
});

test("planning#248 a body edit never writes its own Reviewer record and needs one Reviewer section", () => {
  const fake: Fake = { body: PENDING, head: HEAD };
  const { gh, writes } = fakeGh(fake);
  const forged = PENDING.replace(
    "## Reviewer pending\n\nPending: the coordinator posts the record.",
    `## Reviewer\n\n${AGENT} (independent review of head ${HEAD.slice(0, 12)}): ${COMMENT}`,
  );
  expect(() => editBody(gh, 7, forged)).toThrow("only `bun run review:post` writes it");
  expect(() => editBody(gh, 7, "## Summary\n\nNo section.\n")).toThrow(
    "exactly one Reviewer pending section",
  );
  expect(() => editBody(gh, 7, `${PENDING}\n## Reviewer pending\n`)).toThrow(
    "exactly one Reviewer pending section",
  );
  expect(() => editBody(gh, 7, " \n")).toThrow("The new body is empty.");
  expect(writes).toEqual([]);
});

test("planning#248 pr:body reads the body file and prints only its own messages", () => {
  const fake: Fake = { body: PENDING, head: HEAD };
  const { gh } = fakeGh(fake);
  const out: string[] = [];
  const errors: string[] = [];
  const deps = {
    gh,
    readFile: (): string => PENDING,
    log: (line: string) => out.push(line),
    error: (line: string) => errors.push(line),
  };
  expect(editBodyMain(["7", "body.md"], deps)).toBe(0);
  expect(out).toEqual(["Updated the body of pull request 7: no Reviewer record yet."]);
  expect(editBodyMain(["7"], deps)).toBe(1);
  expect(errors.at(-1)).toBe("Usage: bun run pr:body <pr number> <body file>");
  expect(editBodyMain(["x", "body.md"], deps)).toBe(1);
  expect(errors.at(-1)).toBe("Invalid pull request number.");
  const unreadable = {
    ...deps,
    readFile: (): string => {
      throw new Error("ENOENT secret/path");
    },
  };
  expect(editBodyMain(["7", "body.md"], unreadable)).toBe(1);
  expect(errors.at(-1)).toBe("The body file cannot be read.");
});
