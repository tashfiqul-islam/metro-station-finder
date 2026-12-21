import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";

import { isRecord } from "../lib/guards.ts";
import { gitChangedPaths, gitProcessEnv, isDocsOnly, isEditorOnly } from "./changed-files.ts";

/**
 * Decides the required `Reviewer record` status of a pull request (docs/agents/workflow.md#independent-review).
 *
 * planning#322: a change that is docs-only or editor-only, or a Renovate pull request that changes only files Renovate
 * manages, needs no record. Any
 * other pull request needs a review that `bun run review:post` posted: a pull request review by the repository owner
 * whose text has one `Reviewed-head: <40 hex characters>` line naming the head (or a commit followed only by
 * merges of base commits, so "Update branch" keeps the record) and the line `Verdict: approve`. The newest such review
 * bound to the head decides: approve passes, anything else fails. No bound review leaves the status pending, which
 * blocks the merge without showing the pull request as failed. Any lookup error fails closed.
 *
 * What this cannot prove: that a review ran. Every record is posted from the owner's account, so it is a disposition
 * record bound to the reviewed code. Review text is untrusted: it is only parsed here, never echoed or executed.
 */

export type Decision = "pass" | "pending" | "fail";

export interface ReviewerDecision {
  readonly decision: Decision;
  readonly reason: string;
}

/** The login the event payload gives a pull request Renovate opened (`app/renovate` in `gh`). */
const RENOVATE = "renovate[bot]";
/** The files Renovate manages: the lockfile, package manifests, mise and hk files, and workflow pins. */
const RENOVATE_PATH =
  /^(?:bun\.lock|(?:(?:apps|packages)\/[\w.-]+\/)?package\.json|mise\.toml|mise\.lock|hk\.pkl|\.github\/workflows\/[\w.-]+\.ya?ml)$/u;

/** A Renovate pull request that changes only files Renovate manages; any other path needs a record. */
export function isRenovateUpdate(author: string, paths: readonly string[]): boolean {
  return (
    author === RENOVATE &&
    paths.length > 0 &&
    paths.every((path) => RENOVATE_PATH.test(path) && !path.includes(".."))
  );
}
const HEAD_LINE_START = /^Reviewed-head:/u;
const HEAD_LINE = /^Reviewed-head: ([0-9a-f]{40})$/u;
const VERDICT_LINE_START = /^Verdict:/u;
export const APPROVE = "Verdict: approve";

const lines = (text: string): string[] => text.split(/\r?\n/u);

/** The one reviewed commit a record names, or undefined when it names none, a malformed one or two. */
export function reviewedHead(text: string): string | undefined {
  const found = lines(text).filter((line) => HEAD_LINE_START.test(line));
  return found.length === 1 ? HEAD_LINE.exec(found[0] ?? "")?.[1] : undefined;
}

/** True when the record's only verdict line is exactly `Verdict: approve`. */
export function isApproved(text: string): boolean {
  const verdicts = lines(text).filter((line) => VERDICT_LINE_START.test(line));
  return verdicts.length === 1 && verdicts[0] === APPROVE;
}

/**
 * The bodies of the owner's reviews that carry a `Reviewed-head:` line, newest first, from the pages that
 * `gh api --paginate --slurp .../reviews` returns (oldest first). Throws on any answer not in that shape.
 */
export function ownerRecords(pages: unknown, owner: string): string[] {
  if (!Array.isArray(pages)) throw new Error("The reviews answer is not a list of pages.");
  const found: string[] = [];
  for (const page of pages as unknown[]) {
    if (!Array.isArray(page)) throw new Error("A reviews page is not a list.");
    for (const review of page as unknown[]) {
      const user = isRecord(review) ? review["user"] : undefined;
      const body = isRecord(review) ? (review["body"] ?? "") : undefined;
      if (!isRecord(user) || typeof user["login"] !== "string" || typeof body !== "string")
        throw new Error("A review is not in the expected shape.");
      const byOwner =
        user["login"].toLowerCase() === owner.toLowerCase() && user["type"] === "User";
      if (byOwner && lines(body).some((line) => HEAD_LINE_START.test(line))) found.unshift(body);
    }
  }
  return found;
}

export interface ReviewContext {
  readonly author: string;
  readonly paths: readonly string[];
  /** The owner's review records, newest first (see `ownerRecords`); may throw. */
  readonly records: () => string[];
  /** Whether a reviewed commit (40 hex characters) binds to the head (see `gitBinds`); may throw. */
  readonly binds: (reviewed: string) => boolean;
}

export function evaluateReviewer(context: ReviewContext): ReviewerDecision {
  if (isDocsOnly(context.paths))
    return { decision: "pass", reason: "Docs only; no review record needed." };
  if (isEditorOnly(context.paths))
    return { decision: "pass", reason: "Editor settings only; no review record needed." };
  if (isRenovateUpdate(context.author, context.paths))
    return { decision: "pass", reason: "Renovate pull request; no review record needed." };
  for (const text of context.records()) {
    const reviewed = reviewedHead(text);
    if (reviewed === undefined || !context.binds(reviewed)) continue;
    return isApproved(text)
      ? { decision: "pass", reason: "Review record bound to the head approves it." }
      : {
          decision: "fail",
          reason: `The newest review record bound to the head has no "${APPROVE}" line, or another verdict.`,
        };
  }
  return {
    decision: "pending",
    reason:
      "No review record bound to the head yet. Post one with `bun run review:post` (docs/agents/workflow.md).",
  };
}

/**
 * Whether `reviewed` names the head, or a commit of the head's history after which only merges of base commits
 * came (GitHub's "Update branch"). A merge's own content is not inspected. Only a full commit id binds, never a short
 * name, which could resolve to a tag or branch. Throws when git fails in any other way.
 */
export function gitBinds(base: string, head: string, reviewed: string, cwd?: string): boolean {
  const git = (...args: string[]) =>
    spawnSync("git", args, {
      encoding: "utf8",
      shell: false,
      env: gitProcessEnv(),
      ...(cwd === undefined ? {} : { cwd }),
    });
  if (!/^[0-9a-f]{40}$/u.test(reviewed)) return false;
  const resolved = git("rev-parse", "--verify", "--quiet", `${reviewed}^{commit}`);
  if (resolved.status !== 0) return false;
  const sha = resolved.stdout.trim();
  if (sha === head) return true;
  const ancestor = git("merge-base", "--is-ancestor", sha, head);
  if (ancestor.status === 1) return false;
  if (ancestor.status !== 0) throw new Error("git merge-base failed");
  const added = git("rev-list", "--no-merges", head, `^${sha}`, `^${base}`, "--");
  if (added.status !== 0) throw new Error("git rev-list failed");
  return added.stdout.trim() === "";
}

/** The raw answer listing every review of a pull request, through `gh` with the job's read-only token. */
export function ghReviews(repository: string, number: string): unknown {
  return JSON.parse(
    execFileSync(
      "gh",
      ["api", "--paginate", "--slurp", `repos/${repository}/pulls/${number}/reviews?per_page=100`],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16 * 1024 * 1024 },
    ),
  );
}

export interface Deps {
  readonly changedPaths: (base: string, head: string) => string[];
  readonly reviews: (repository: string, number: string) => unknown;
  readonly binds: (base: string, head: string, reviewed: string) => boolean;
  readonly log: (message: string) => void;
  readonly error: (message: string) => void;
  /** Writes one step output (`name=value`) for the workflow job that sets the commit status. */
  readonly output: (name: "decision" | "summary", value: string) => void;
}

const SHA = /^[0-9a-f]{40}$/u;
/** Each part starts with a word character, so `.` and `..` can never form a path segment. */
const REPOSITORY = /^(\w[\w.-]{0,99})\/\w[\w.-]{0,99}$/u;
const PR_NUMBER = /^[1-9]\d{0,8}$/u;
/** A GitHub login, or an App's `name[bot]` login. */
const LOGIN = /^[\w-]{1,39}(?:\[bot\])?$/u;

/**
 * Process entry. `GH_TOKEN` (`github.token`, read-only) reaches only `gh` and is never printed. The decision (pass,
 * fail or pending) and its fixed one-line reason go to the file named by `GITHUB_OUTPUT`.
 */
export function reviewerRecordMain(
  env: Readonly<Record<string, string | undefined>>,
  deps: Deps = {
    changedPaths: (base, head) => gitChangedPaths(base, head),
    reviews: ghReviews,
    binds: (base, head, reviewed) => gitBinds(base, head, reviewed),
    log: (m) => console.log(m),
    error: (m) => console.error(m),
    output: (name, value) => appendFileSync(env["GITHUB_OUTPUT"] ?? "", `${name}=${value}\n`),
  },
): void {
  const base = env["BASE_SHA"] ?? "";
  const head = env["HEAD_SHA"] ?? "";
  const repository = env["REPOSITORY"] ?? "";
  const number = env["PR_NUMBER"] ?? "";
  const author = env["PR_AUTHOR"] ?? "";
  const owner = REPOSITORY.exec(repository)?.[1];
  if (
    !SHA.test(base) ||
    !SHA.test(head) ||
    owner === undefined ||
    !PR_NUMBER.test(number) ||
    !LOGIN.test(author) ||
    !env["GH_TOKEN"] ||
    !env["GITHUB_OUTPUT"]
  ) {
    deps.error(
      "BASE_SHA, HEAD_SHA, REPOSITORY, PR_NUMBER, PR_AUTHOR, GH_TOKEN and GITHUB_OUTPUT must be set and well formed.",
    );
    process.exitCode = 1;
    return;
  }
  try {
    const result = evaluateReviewer({
      author,
      paths: deps.changedPaths(base, head),
      records: () => ownerRecords(deps.reviews(repository, number), owner),
      binds: (reviewed) => deps.binds(base, head, reviewed),
    });
    // The decision goes to the workflow's `finish` job, which alone sets the commit status (planning#256).
    deps.output("decision", result.decision);
    // A commit status description holds at most 140 characters; the full reason is in this job's log.
    deps.output("summary", result.reason.slice(0, 140));
    if (result.decision === "fail") {
      deps.error(result.reason);
      process.exitCode = 1;
    } else deps.log(result.reason);
  } catch {
    // Fixed text only: a gh or git message can carry a URL or a token scope. `finish` then posts failure.
    deps.error("The Reviewer record could not be evaluated: a git or GitHub read failed.");
    process.exitCode = 1;
  }
}

if (import.meta.main) reviewerRecordMain(process.env);
