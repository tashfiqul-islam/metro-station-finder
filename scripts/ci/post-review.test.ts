import { withFakeGh } from "../lib/fake-gh";
import { isRecord } from "../lib/guards";
import {
  buildRecord,
  PostReviewError,
  postReview,
  postReviewMain,
  realGh,
  type Gh,
} from "./post-review";
import { evaluateReviewer, ownerRecords } from "./reviewer-record";

const HEAD = "a".repeat(40);
const MOVED = "b".repeat(40);
const URL = "https://github.com/o/r/pull/7";
const REVIEW = `${URL}#pullrequestreview-555`;
const AGENT = "independent-reviewer";
const REPORT = "## Findings\n\nMinor: x, fixed in abc1234.\n\nVerdict: approve\n";

interface Fake {
  head?: string;
  state?: string;
  view?: string;
  posted?: string;
}

/** A gh stand-in holding one pull request; records every call and the JSON each write sent. */
function fakeGh(fake: Fake = {}) {
  const calls: string[] = [];
  const writes: unknown[] = [];
  const gh: Gh = (args, input) => {
    const key = args.join(" ");
    calls.push(key);
    if (key === "pr view 7 --json headRefOid,state,url")
      return (
        fake.view ??
        JSON.stringify({ headRefOid: fake.head ?? HEAD, state: fake.state ?? "OPEN", url: URL })
      );
    if (key === "api --method POST repos/o/r/pulls/7/reviews --input -") {
      writes.push(JSON.parse(input ?? ""));
      return fake.posted ?? JSON.stringify({ html_url: REVIEW });
    }
    throw new Error(`unexpected gh call: ${key}`);
  };
  return { gh, calls, writes };
}

test("planning#322 posts one COMMENT review pinned to the head, and the record passes the check", () => {
  const { gh, writes } = fakeGh();
  expect(postReview(gh, 7, HEAD, REPORT, AGENT)).toBe(REVIEW);
  expect(writes).toHaveLength(1);
  const sent = writes[0];
  if (!isRecord(sent) || typeof sent["body"] !== "string") throw new Error("no review body");
  expect(sent["commit_id"]).toBe(HEAD);
  expect(sent["event"]).toBe("COMMENT");
  expect(sent["body"]).toBe(buildRecord(AGENT, REPORT, HEAD));
  const records = ownerRecords([[{ user: { login: "o", type: "User" }, body: sent["body"] }]], "o");
  const result = evaluateReviewer({
    author: "person",
    paths: ["scripts/ci/post-review.ts"],
    records: () => records,
    binds: (reviewed) => reviewed === HEAD,
  });
  expect(result.decision).toBe("pass");
});

test("planning#322 the record is the agent header, the report and the head line", () => {
  expect(buildRecord(" agent ", "\nReport.\nVerdict: approve\n\n", HEAD)).toBe(
    `Independent review by agent\n\nReport.\nVerdict: approve\n\nReviewed-head: ${HEAD}\n`,
  );
});

test("planning#322 refuses a bad number, head, agent or report before calling gh", () => {
  for (const [number, head, report, agent, message] of [
    [0, HEAD, REPORT, AGENT, "Invalid pull request number."],
    [7, "abc", REPORT, AGENT, "The reviewed head must be 40 lowercase hexadecimal characters."],
    [7, HEAD, REPORT, "two\nlines", "Invalid agent name: 1 to 80 plain characters on one line."],
    [7, HEAD, " \n", AGENT, "The report is empty."],
    [7, HEAD, "x".repeat(60_001), AGENT, "The report is too large for a review."],
    [7, HEAD, `${REPORT}Reviewed-head: ${HEAD}\n`, AGENT, "the script adds it"],
    [7, HEAD, "No verdict.\n", AGENT, '"Verdict: approve"'],
    [7, HEAD, "Verdict: changes requested\n", AGENT, '"Verdict: approve"'],
    [7, HEAD, `${REPORT}Verdict: approve\n`, AGENT, '"Verdict: approve"'],
  ] as const) {
    const { gh, calls } = fakeGh();
    expect(() => postReview(gh, number, head, report, agent)).toThrow(message);
    expect(calls).toEqual([]);
  }
});

test("planning#322 a moved head, a closed or oddly shaped pull request stops before any write", () => {
  for (const [fake, message] of [
    [{ head: MOVED }, "not the current pull request head"],
    [{ state: "MERGED" }, "not open"],
    [{ view: "not json" }, "cannot be read"],
    [{ view: "[]" }, "cannot be read"],
    [{ view: JSON.stringify({ headRefOid: "x", state: "OPEN", url: URL }) }, "expected shape"],
    [
      { view: JSON.stringify({ headRefOid: HEAD, state: "OPEN", url: `${URL}0` }) },
      "expected shape",
    ],
  ] as const) {
    const { gh, writes } = fakeGh(fake);
    expect(() => postReview(gh, 7, HEAD, REPORT, AGENT)).toThrow(message);
    expect(writes).toEqual([]);
  }
});

test("planning#322 a post answer that is not JSON or has no or a foreign link is an error", () => {
  for (const posted of [
    "not json",
    "{}",
    JSON.stringify({ html_url: "https://github.com/o/r/pull/8#pullrequestreview-1" }),
    JSON.stringify({ html_url: `${URL}#issuecomment-1` }),
  ]) {
    const { gh } = fakeGh({ posted });
    expect(() => postReview(gh, 7, HEAD, REPORT, AGENT)).toThrow(PostReviewError);
  }
});

test("planning#202 the command reads the report file and exits non-zero with a fixed message", () => {
  const out: string[] = [];
  const errors: string[] = [];
  const deps = {
    gh: fakeGh().gh,
    readFile: () => REPORT,
    log: (m: string) => out.push(m),
    error: (m: string) => errors.push(m),
  };
  expect(postReviewMain(["7", HEAD, "report.md", AGENT], deps)).toBe(0);
  expect(out).toEqual([`Posted ${REVIEW}.`]);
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
  expect(errors.at(-1)).toBe("The pull request cannot be read.");
});

test("planning#202 the real gh runner returns stdout and turns a failure into a fixed message", async () => {
  await withFakeGh(() => {
    expect(realGh(["pr", "view"], "in")).toContain("pr view");
    process.env["FAKE_GH"] = "fail";
    expect(() => realGh(["pr", "view"])).toThrow("gh pr failed (exit 4)");
    expect(() => realGh([])).toThrow(PostReviewError);
  });
});
