import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { isRecord } from "../lib/guards.ts";
import { APPROVE, isApproved } from "./reviewer-record.ts";

/**
 * Posts the independent review record of a pull request (planning#322, docs/agents/workflow.md#independent-review):
 * a pull request review (event `COMMENT`, pinned to the head) whose text is a header naming the agent, the
 * reviewer's report with its `Verdict: approve` line, and `Reviewed-head: <head SHA>`. Submitting the review re-runs
 * the `Reviewer record` check. The coordinator runs
 * `bun run review:post <pr> <reviewed-head> <report-file> <agent>`; the pull request body is never touched.
 *
 * Nothing is posted when an argument or the report is unusable or the head moved. `gh` runs without a shell and the
 * report is only ever sent as JSON on stdin. Messages are fixed text.
 */

export type Gh = (args: readonly string[], input?: string) => string;

/** A failure with a fixed, safe message. */
export class PostReviewError extends Error {}

export const realGh: Gh = (args, input) => {
  try {
    return execFileSync("gh", [...args], {
      encoding: "utf8",
      input,
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 16 * 1024 * 1024,
    });
  } catch (error) {
    const code = isRecord(error) && typeof error["status"] === "number" ? error["status"] : "?";
    throw new PostReviewError(`gh ${args[0] ?? ""} failed (exit ${code})`);
  }
};

const SHA = /^[0-9a-f]{40}$/u;
const AGENT = /^[\w.:@/+ -]{1,80}$/u;
const PR_NUMBER = /^[1-9]\d{0,8}$/u;
const PR_URL = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)$/u;
const HEAD_LINE = /^Reviewed-head:/mu;
/** GitHub caps a review body at 65,536 characters; leave room for the header and the head line. */
const MAX_REPORT = 60_000;

/** The record text: the agent header, the report, then the head line. */
export function buildRecord(agent: string, report: string, head: string): string {
  return `Independent review by ${agent.trim()}\n\n${report.trim()}\n\nReviewed-head: ${head}\n`;
}

function readPull(gh: Gh, number: number): { readonly head: string; readonly repo: string } {
  let data: unknown;
  try {
    data = JSON.parse(gh(["pr", "view", String(number), "--json", "headRefOid,state,url"]));
  } catch (error) {
    if (error instanceof PostReviewError) throw error;
    throw new PostReviewError("The pull request cannot be read.");
  }
  if (!isRecord(data)) throw new PostReviewError("The pull request cannot be read.");
  if (data["state"] !== "OPEN") throw new PostReviewError("The pull request is not open.");
  const url = PR_URL.exec(typeof data["url"] === "string" ? data["url"] : "");
  const head = data["headRefOid"];
  if (url === null || Number(url[2]) !== number || typeof head !== "string" || !SHA.test(head))
    throw new PostReviewError("The pull request answer is not in the expected shape.");
  return { head, repo: url[1] ?? "" };
}

/** Posts the record as a pull request review. Returns the review URL. */
export function postReview(
  gh: Gh,
  number: number,
  reviewedHead: string,
  report: string,
  agent: string,
): string {
  if (!PR_NUMBER.test(String(number))) throw new PostReviewError("Invalid pull request number.");
  if (!SHA.test(reviewedHead))
    throw new PostReviewError("The reviewed head must be 40 lowercase hexadecimal characters.");
  if (!AGENT.test(agent) || agent.trim() === "")
    throw new PostReviewError("Invalid agent name: 1 to 80 plain characters on one line.");
  if (report.trim() === "") throw new PostReviewError("The report is empty.");
  if (report.length > MAX_REPORT)
    throw new PostReviewError("The report is too large for a review.");
  if (HEAD_LINE.test(report))
    throw new PostReviewError(
      'The report must not contain a "Reviewed-head:" line; the script adds it.',
    );
  if (!isApproved(report))
    throw new PostReviewError(
      `The report needs exactly one verdict line, "${APPROVE}". Fix the findings and review again; nothing was posted.`,
    );

  const pull = readPull(gh, number);
  // The record states what was reviewed; it never takes the head implicitly.
  if (pull.head !== reviewedHead)
    throw new PostReviewError(
      "The reviewed head is not the current pull request head; nothing was posted. Review the new head.",
    );
  let posted: unknown;
  try {
    posted = JSON.parse(
      gh(
        ["api", "--method", "POST", `repos/${pull.repo}/pulls/${number}/reviews`, "--input", "-"],
        JSON.stringify({
          commit_id: pull.head,
          event: "COMMENT",
          body: buildRecord(agent, report, pull.head),
        }),
      ),
    );
  } catch (error) {
    if (error instanceof PostReviewError) throw error;
    throw new PostReviewError("gh api POST returned something that is not JSON.");
  }
  const url = isRecord(posted) && typeof posted["html_url"] === "string" ? posted["html_url"] : "";
  if (
    !new RegExp(
      `^https://github\\.com/${pull.repo.replaceAll(".", "\\.")}/pull/${number}#pullrequestreview-\\d+$`,
      "u",
    ).test(url)
  )
    throw new PostReviewError("The review was posted but its link is not in the expected shape.");
  return url;
}

export interface Deps {
  readonly gh: Gh;
  readonly readFile: (path: string, encoding: "utf8") => string;
  readonly log: (message: string) => void;
  readonly error: (message: string) => void;
}

/** CLI body: `<pr number> <reviewed head> <report file> <agent name>`. Returns the exit code. */
export function postReviewMain(argv: readonly string[], deps: Deps): number {
  try {
    const [number, head, file, agent, ...extra] = argv;
    if (
      number === undefined ||
      head === undefined ||
      file === undefined ||
      agent === undefined ||
      extra.length > 0
    )
      throw new PostReviewError(
        "Usage: bun run review:post <pr number> <reviewed head> <report file> <agent name>",
      );
    if (!PR_NUMBER.test(number)) throw new PostReviewError("Invalid pull request number.");
    let report: string;
    try {
      report = deps.readFile(file, "utf8");
    } catch {
      throw new PostReviewError("The report file cannot be read.");
    }
    deps.log(`Posted ${postReview(deps.gh, Number(number), head, report, agent)}.`);
    return 0;
  } catch (error) {
    // Only our own text is printed: anything else could carry response or report text.
    deps.error(
      error instanceof PostReviewError ? error.message : "Posting the review failed unexpectedly.",
    );
    return 1;
  }
}

export const REAL: Deps = {
  gh: realGh,
  readFile: readFileSync,
  log: console.log,
  error: console.error,
};

if (import.meta.main) process.exitCode = postReviewMain(process.argv.slice(2), REAL);
