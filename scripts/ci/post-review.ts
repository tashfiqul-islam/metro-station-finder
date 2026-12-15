import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { isRecord } from "../lib/guards.ts";
import {
  dispositionsFailure,
  headingLevels,
  isPendingValue,
  readReviewerValue,
  reviewerHeadings,
  reviewTier,
  verdictFailure,
} from "./reviewer-record.ts";

/**
 * Posts the independent review record for a pull request (planning#202, docs/agents/workflow.md): one comment
 * holding the reviewer's report and `Reviewed-head: <head SHA>`, then the pull request body's `Reviewer` (or
 * `Reviewer pending`) section rewritten to name the agent and link that comment. The coordinator runs
 * `bun run review:post <pr> <reviewed-head> <report-file> <agent>` so nobody hand-edits a body (a hand edit once blanked one).
 *
 * Every other byte of the body is kept. Nothing is written when the section is missing or ambiguous, when the
 * report is unusable or when the new body would be empty; all of that is checked before the comment is posted.
 * `gh` runs without a shell and the report is only ever sent as JSON on stdin. Messages are fixed text.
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
const PR_URL = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)$/u;
/** The attribution line agents end a body with; a section stops before it so it is never swallowed. */
const ATTRIBUTION = /^🤖 Generated with/u;
const HEAD_LINE = /^Reviewed-head:/imu;
const SECTION_HEADING = /^( {0,3}#{1,6})[ \t]*reviewer(?:[ \t]+pending)?[ \t]*#*[ \t]*$/iu;
/** GitHub caps a comment at 65,536 characters; leave room for the head line. */
const MAX_REPORT = 60_000;

/** `gh pr view --json files` lists at most 100 files; at the cap the list may be partial. */
const FILE_CAP = 100;

/** The comment text: the report, then the head line. */
export function buildComment(report: string, head: string): string {
  return `${report.trimEnd()}\n\nReviewed-head: ${head}\n`;
}

/**
 * Refuses a report the Reviewer record check would reject for its shape (planning#226): Tier C needs a
 * Dispositions section with real content; a Tier B report (or an optional Tier A one) may have a
 * `Verdict: approve` line instead. The tier here counts every changed `package.json` as a possible version bump,
 * so the check stays the authority.
 */
export function reportShapeFailure(report: string, files: readonly string[]): string {
  if (dispositionsFailure(report) === "") return "";
  const tierB = files.length < FILE_CAP && reviewTier(files, () => true) !== "C";
  if (!tierB)
    return `This pull request is Tier C, so the report ${dispositionsFailure(report)} Nothing was posted.`;
  return verdictFailure(report) === ""
    ? ""
    : `The report needs a "Verdict: approve" line (Tier B) or a Dispositions section with real content; it ${verdictFailure(report)} Nothing was posted.`;
}

/** Blanks HTML comments (GitHub hides them) but keeps every newline, so offsets still match the original. */
function maskComments(text: string): string {
  let result = "";
  let position = 0;
  for (;;) {
    const start = text.indexOf("<!--", position);
    if (start === -1) return result + text.slice(position);
    const close = text.indexOf("-->", start + 4);
    const end = close === -1 ? text.length : close + 3;
    result += text.slice(position, start) + text.slice(start, end).replaceAll(/[^\n]/gu, " ");
    position = end;
  }
}

/**
 * The body with its one `Reviewer` / `Reviewer pending` section replaced by `Reviewer` and `content`. The
 * section runs to the next heading of the same or a higher level, or to a trailing attribution line
 * (`🤖 Generated with ...`), whichever comes first; the blank lines after it, the line ending
 * style and everything outside it are kept byte for byte. Throws when the section is missing or ambiguous
 * (headings in code fences and HTML comments do not count) or when the result would be empty.
 */
export function rewriteReviewerSection(body: string, content: string): string {
  if (content.trim() === "") throw new PostReviewError("The new Reviewer text is empty.");
  const lines = body.split(/(?<=\n)/u);
  const bare = maskComments(body)
    .split(/(?<=\n)/u)
    .map((line) => line.replace(/\r?\n$/u, ""));
  const levels = headingLevels(bare);
  const starts = bare.flatMap((line, index) =>
    (levels[index] ?? 0) > 0 && SECTION_HEADING.test(line) ? [index] : [],
  );
  const [start] = starts;
  if (start === undefined)
    throw new PostReviewError("The pull request body has no Reviewer section.");
  if (starts.length > 1)
    throw new PostReviewError("The pull request body has more than one Reviewer section.");
  const level = levels[start] ?? 0;
  let end = start + 1;
  while (
    end < lines.length &&
    !((levels[end] ?? 0) > 0 && (levels[end] ?? 0) <= level) &&
    !ATTRIBUTION.test(bare[end] ?? "")
  )
    end += 1;
  const hashes = SECTION_HEADING.exec(bare[start] ?? "")?.[1] ?? "##";
  const eol = (lines[start] ?? "").endsWith("\r\n") ? "\r\n" : "\n";
  const tail = /\s*$/u.exec(lines.slice(start, end).join(""))?.[0] ?? "";
  const before = lines.slice(0, start).join("");
  const after = lines.slice(end).join("");
  const section = `${hashes} Reviewer${eol}${eol}${content}${tail}`;
  const result = before + section + after;
  // Read back: only the section changed (byte for byte outside it) and the record reads as the new text.
  if (
    !result.startsWith(before) ||
    !result.endsWith(after) ||
    result.length !== before.length + section.length + after.length ||
    !readReviewerValue(result).includes(content)
  )
    throw new PostReviewError("The rewritten Reviewer section cannot be read back.");
  return result;
}

interface Pull {
  readonly body: string;
  readonly files: readonly string[];
  readonly head: string;
  readonly repo: string;
  readonly number: number;
}

function readPull(gh: Gh, number: number): Pull {
  let data: unknown;
  try {
    data = JSON.parse(
      gh(["pr", "view", String(number), "--json", "body,files,headRefOid,state,url"]),
    );
  } catch (error) {
    if (error instanceof PostReviewError) throw error;
    throw new PostReviewError("The pull request cannot be read.");
  }
  if (!isRecord(data)) throw new PostReviewError("The pull request cannot be read.");
  if (data["state"] !== "OPEN") throw new PostReviewError("The pull request is not open.");
  const url = PR_URL.exec(typeof data["url"] === "string" ? data["url"] : "");
  const head = data["headRefOid"];
  const files = Array.isArray(data["files"])
    ? data["files"].map((file) => (isRecord(file) ? file["path"] : undefined))
    : undefined;
  if (
    url === null ||
    Number(url[3]) !== number ||
    typeof head !== "string" ||
    !SHA.test(head) ||
    files === undefined ||
    !files.every((path) => typeof path === "string")
  )
    throw new PostReviewError("The pull request answer is not in the expected shape.");
  return {
    body: typeof data["body"] === "string" ? data["body"] : "",
    files,
    head,
    repo: `${url[1]}/${url[2]}`,
    number,
  };
}

function send(gh: Gh, method: "POST" | "PATCH", path: string, payload: unknown): unknown {
  try {
    return JSON.parse(
      gh(["api", "--method", method, path, "--input", "-"], JSON.stringify(payload)),
    );
  } catch (error) {
    if (error instanceof PostReviewError) throw error;
    throw new PostReviewError(`gh api ${method} returned something that is not JSON.`);
  }
}

/** Posts the record and rewrites the body. Returns the comment URL. */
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
    throw new PostReviewError("The report is too large for a comment.");
  if (HEAD_LINE.test(report))
    throw new PostReviewError(
      'The report must not contain a "Reviewed-head:" line; the script adds it.',
    );

  const pull = readPull(gh, number);
  // The record states what was reviewed; it never takes the head implicitly.
  if (pull.head !== reviewedHead)
    throw new PostReviewError(
      "The reviewed head is not the current pull request head; nothing was posted. Review the new head.",
    );
  const shape = reportShapeFailure(report, pull.files);
  if (shape !== "") throw new PostReviewError(shape);
  const content = (url: string, head: string): string =>
    `${agent.trim()} (independent review of head ${head.slice(0, 12)}): ${url}`;
  // Dry run with a stand-in link: every refusal happens before anything is posted.
  rewriteReviewerSection(
    pull.body,
    content(`https://github.com/${pull.repo}/pull/${number}#issuecomment-0`, pull.head),
  );

  const posted = send(gh, "POST", `repos/${pull.repo}/issues/${number}/comments`, {
    body: buildComment(report, pull.head),
  });
  const url = isRecord(posted) && typeof posted["html_url"] === "string" ? posted["html_url"] : "";
  if (
    !new RegExp(
      `^https://github\\.com/${pull.repo.replaceAll(".", "\\.")}/pull/${number}#issuecomment-\\d+$`,
      "u",
    ).test(url)
  )
    throw new PostReviewError("The comment was posted but its link is not in the expected shape.");

  // Read again: the body may have been edited and the head may have moved while the comment was posted.
  const fresh = readPull(gh, number);
  if (fresh.head !== pull.head)
    throw new PostReviewError(
      `The head moved after the comment ${url} was posted; the body is unchanged. Review the new head and run again.`,
    );
  const body = rewriteReviewerSection(fresh.body, content(url, pull.head));
  let updated: unknown;
  try {
    updated = send(gh, "PATCH", `repos/${pull.repo}/pulls/${number}`, { body });
  } catch {
    throw new PostReviewError(`The comment ${url} was posted but the body update failed.`);
  }
  if (!isRecord(updated) || typeof updated["body"] !== "string" || !updated["body"].includes(url))
    throw new PostReviewError(
      `The comment ${url} was posted but the body update is not confirmed.`,
    );
  return url;
}

/**
 * The Reviewer record of a body: its Reviewer section's text up to a trailing attribution line, or "" when there
 * is none or the section only says `pending` (planning#286).
 */
function reviewerRecord(body: string): string {
  const lines = readReviewerValue(body).split("\n");
  const end = lines.findIndex((line) => ATTRIBUTION.test(line));
  const record = lines
    .slice(0, end === -1 ? lines.length : end)
    .join("\n")
    .trim();
  return isPendingValue(record) ? "" : record;
}

/**
 * planning#248: replaces the body of an open pull request with `body` but keeps the Reviewer record the current
 * body holds, so an edit from a stale copy cannot put `Reviewer pending` back over a posted record. `body` must
 * have one Reviewer or Reviewer pending section, and never a record of its own: only `review:post` writes it.
 */
export function editBody(gh: Gh, number: number, body: string): string {
  if (!PR_NUMBER.test(String(number))) throw new PostReviewError("Invalid pull request number.");
  if (body.trim() === "") throw new PostReviewError("The new body is empty.");
  if (reviewerHeadings(body).total !== 1)
    throw new PostReviewError("The new body must have exactly one Reviewer pending section.");
  const own = reviewerRecord(body);
  const pull = readPull(gh, number);
  const record = reviewerRecord(pull.body);
  if (own !== "" && own !== record)
    throw new PostReviewError(
      "The new body has its own Reviewer record; only `bun run review:post` writes it. Use a Reviewer pending section.",
    );
  const next = record === "" ? body : rewriteReviewerSection(body, record);
  let updated: unknown;
  try {
    updated = send(gh, "PATCH", `repos/${pull.repo}/pulls/${number}`, { body: next });
  } catch {
    throw new PostReviewError("The body update failed.");
  }
  if (!isRecord(updated) || updated["body"] !== next)
    throw new PostReviewError("The body update is not confirmed.");
  return record === "" ? "no Reviewer record yet" : "the Reviewer record kept";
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
    const url = postReview(deps.gh, Number(number), head, report, agent);
    deps.log(`Posted ${url} and updated the Reviewer section of pull request ${number}.`);
    return 0;
  } catch (error) {
    // Only our own text is printed: anything else could carry response or report text.
    deps.error(
      error instanceof PostReviewError ? error.message : "Posting the review failed unexpectedly.",
    );
    return 1;
  }
}

/** CLI body of `bun run pr:body <pr number> <body file>` (planning#248). Returns the exit code. */
export function editBodyMain(argv: readonly string[], deps: Deps): number {
  try {
    const [number, file, ...extra] = argv;
    if (number === undefined || file === undefined || extra.length > 0)
      throw new PostReviewError("Usage: bun run pr:body <pr number> <body file>");
    if (!PR_NUMBER.test(number)) throw new PostReviewError("Invalid pull request number.");
    let body: string;
    try {
      body = deps.readFile(file, "utf8");
    } catch {
      throw new PostReviewError("The body file cannot be read.");
    }
    deps.log(
      `Updated the body of pull request ${number}: ${editBody(deps.gh, Number(number), body)}.`,
    );
    return 0;
  } catch (error) {
    deps.error(
      error instanceof PostReviewError ? error.message : "Editing the body failed unexpectedly.",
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
