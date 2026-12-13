import { withFakeGh } from "../lib/fake-gh";
import { isRecord } from "../lib/guards";
import {
  buildComment,
  postReview,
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
    if (key === "pr view 7 --json body,headRefOid,state,url") {
      const head =
        posted && fake.headAfterComment !== undefined ? fake.headAfterComment : fake.head;
      return JSON.stringify({ body: fake.body, headRefOid: head, state: "OPEN", url: URL });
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

test("planning#202 AC1 posts the report with the head line and links it from the Reviewer section", () => {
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
});

test("planning#202 AC1 the rewritten body and the comment pass the Reviewer record check", async () => {
  const fake: Fake = { body: PENDING, head: HEAD };
  const { gh, writes } = fakeGh(fake);
  postReview(gh, 7, HEAD, REPORT, AGENT);
  const result = await evaluateReviewer(fake.body, ["scripts/ci/post-review.ts"], {
    owner: "o",
    repo: "r",
    number: 7,
    head: HEAD,
    sleep: () => Promise.resolve(),
    lookups: {
      record: () =>
        Promise.resolve({
          body: commentText(writes),
          target: "https://api.github.com/repos/o/r/issues/7",
        }),
      commits: () => Promise.resolve([{ sha: HEAD, parents: [] }]),
      isBaseAncestor: () => Promise.resolve(true),
    },
  });
  expect(result.ok).toBe(true);
});

test("planning#202 a report without dispositions gets a placeholder section, one with them does not", () => {
  expect(buildComment("## Findings\n\nnone\n", HEAD)).toContain("## Dispositions");
  expect(buildComment("### Dispositions\n\nfixed\n", HEAD)).not.toContain("Pending");
  expect(buildComment("## Findings\n\nnone\n", HEAD).endsWith(`Reviewed-head: ${HEAD}\n`)).toBe(
    true,
  );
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
  expect(() => rewriteReviewerSection("## Reviewer pending\n", "")).toThrow("empty");
  expect(() => rewriteReviewerSection("## Reviewer pending\n", "  \n")).toThrow("empty");
  // Text GitHub would hide cannot stand in for the record.
  expect(() => rewriteReviewerSection("## Reviewer pending\n", "<!-- x -->")).toThrow("read back");
});

test("planning#202 refuses a report that carries its own Reviewed-head line, is empty or is too large", () => {
  const fake: Fake = { body: PENDING, head: HEAD };
  const { gh, writes } = fakeGh(fake);
  expect(() => postReview(gh, 7, HEAD, `x\nReviewed-head: ${MOVED}\n`, AGENT)).toThrow(
    "Reviewed-head",
  );
  expect(() => postReview(gh, 7, HEAD, "  \n", AGENT)).toThrow("empty");
  expect(() => postReview(gh, 7, HEAD, "x".repeat(60_001), AGENT)).toThrow("too large");
  expect(writes).toEqual([]);
});

test("planning#202 refuses a bad agent name or pull request number before calling gh", () => {
  const { gh, calls } = fakeGh({ body: PENDING, head: HEAD });
  expect(() => postReview(gh, 7, HEAD, REPORT, "")).toThrow("agent");
  expect(() => postReview(gh, 7, HEAD, REPORT, "a\nb")).toThrow("agent");
  expect(() => postReview(gh, 0, HEAD, REPORT, AGENT)).toThrow("pull request number");
  expect(calls).toEqual([]);
});

test("planning#202 a head that moves after the comment is posted leaves the body untouched", () => {
  const fake: Fake = { body: PENDING, head: HEAD, headAfterComment: MOVED };
  const { gh, writes } = fakeGh(fake);
  expect(() => postReview(gh, 7, HEAD, REPORT, AGENT)).toThrow(COMMENT);
  expect(writes.map((w) => w.what)).toEqual(["comment"]);
  expect(fake.body).toBe(PENDING);
});

const merged: Gh = () =>
  JSON.stringify({ body: PENDING, headRefOid: HEAD, state: "MERGED", url: URL });

test("planning#202 refuses a pull request that is not open", () => {
  expect(() => postReview(merged, 7, HEAD, REPORT, AGENT)).toThrow("not open");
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

test("planning#202 a pull request answer that is unreadable or oddly shaped stops before any write", () => {
  const answers = [
    "not json",
    "[]",
    JSON.stringify({
      body: "x",
      headRefOid: HEAD,
      state: "OPEN",
      url: "https://elsewhere/o/r/pull/7",
    }),
    JSON.stringify({
      body: "x",
      headRefOid: HEAD,
      state: "OPEN",
      url: "https://github.com/o/r/pull/8",
    }),
    JSON.stringify({ body: "x", headRefOid: "short", state: "OPEN", url: URL }),
    JSON.stringify({ headRefOid: HEAD, state: "OPEN", url: URL }),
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

test("planning#202 the command refuses bad arguments and an unreadable file with a fixed message", () => {
  const errors: string[] = [];
  const deps = {
    gh: fakeGh({ body: PENDING, head: HEAD }).gh,
    readFile: (): string => {
      throw new Error("ENOENT secret/path");
    },
    log: (m: string) => errors.push(m),
    error: (m: string) => errors.push(m),
  };
  expect(postReviewMain(["x", HEAD, "r.md", AGENT], deps)).toBe(1);
  expect(postReviewMain(["7", HEAD, "r.md", AGENT, "extra"], deps)).toBe(1);
  expect(postReviewMain(["7", HEAD, "missing.md", AGENT], deps)).toBe(1);
  expect(errors[0]).toBe("Invalid pull request number.");
  expect(errors[1]).toContain("Usage");
  expect(errors[2]).toBe("The report file cannot be read.");
});

test("planning#202 refuses a reviewed head that is not the current head, with nothing posted", () => {
  const fake: Fake = { body: PENDING, head: MOVED };
  const { gh, writes } = fakeGh(fake);
  expect(() => postReview(gh, 7, HEAD, REPORT, AGENT)).toThrow("not the current pull request head");
  expect(writes).toEqual([]);
  expect(fake.body).toBe(PENDING);
  for (const bad of ["", "abc", HEAD.toUpperCase(), `${HEAD}0`])
    expect(() => postReview(gh, 7, bad, REPORT, AGENT)).toThrow("40 lowercase");
  expect(writes).toEqual([]);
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

test("planning#202 the posted body keeps the attribution line when Reviewer pending is the last heading", () => {
  const body = `## Ticket\n\nx\n\n## Reviewer pending\n\nwait\n${SIGNATURE}`;
  const fake: Fake = { body, head: HEAD };
  postReview(fakeGh(fake).gh, 7, HEAD, REPORT, AGENT);
  expect(fake.body.endsWith(SIGNATURE)).toBe(true);
  expect(fake.body).toContain(COMMENT);
});
