import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

import { cleanGitEnv } from "../lib/git-env.ts";
import {
  createLookups,
  LookupError,
  type FetchJson,
  type Lookups,
  type PrCommit,
  type PullRef,
  type RecordKind,
  type RecordText,
} from "./reviewer-lookups.ts";

/**
 * Decides whether a pull request body records an independent reviewer (METRO-36, docs/agents/workflow.md).
 *
 * What this proves (METRO-134): the `Reviewer` section is present, is not a placeholder, and links to an issue
 * comment or a pull request review on THIS pull request whose text has one `Reviewed-head: <sha>` line, where
 * the SHA is a commit of the pull request and is either the head or followed only by merges that bring in
 * base commits (GitHub's "Update branch"). What it cannot prove: authenticity. Every comment is posted from
 * the owner's account, so this is a disposition record bound to the reviewed code, not proof a review ran.
 *
 * The body and the comment are untrusted text: only ever parsed here as data, never executed or echoed, and
 * every scan is linear and size-bounded so a huge text cannot stall the job. Failure reasons are fixed text.
 * Any lookup error fails closed.
 *
 * Review tier (planning#226) comes from the changed paths only, never from a label or the body: Tier A (docs only)
 * needs no record; Tier B (tests, `scripts/{lib,smoke,build}` tooling without sensitive names, dependency-only manifest and lockfile changes)
 * accepts a short record with a `Verdict: approve` line; anything else is Tier C and its record needs a
 * `Dispositions` heading. Both record tiers keep the placeholder rejection and the head binding.
 */

export interface ReviewerDecision {
  readonly ok: boolean;
  /** True only when no record exists yet (a `Reviewer pending` section): not passed, not failed (planning#211). */
  readonly pending?: true;
  readonly reason: string;
}

const MARKER = /^none \(docs only\)/iu;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]|$)/u;
const REVIEWER_HEADING = /^ {0,3}#{1,6}[ \t]*reviewer[ \t]*#*[ \t]*$/iu;
const PENDING_HEADING = /^ {0,3}#{1,6}[ \t]*reviewer[ \t]+pending[ \t]*#*[ \t]*$/iu;
const FENCE = /^ {0,3}(`{3,}|~{3,})/u;
const DOCS_PATH = /^(?:docs\/(?:[^/\\]+\/)*[^/\\]+\.md|[^/\\]+\.md)$/u;
const MIN_VALUE_LENGTH = 10;
/** Tier B test paths: e2e, the web test support, and test files of the apps and packages. */
const TEST_PATH = /^(?:e2e\/|apps\/web\/test-support\/|(?:apps|packages)\/.+\.test\.tsx?$)/u;
/** The only Tier B tooling under `scripts/`: gates, policy tests, CI and release code are gate policy (Tier C). */
const TOOLING_SCRIPT = /^scripts\/(?:lib|smoke|build)\//u;
/** Sensitive names stay Tier C even inside the tooling folders. */
const SENSITIVE_SCRIPT =
  /secret|token|credential|permission|deny|containment|coordinates|maps-key|git-env|git-isolation/iu;
const MANIFEST = /^(?:(?:apps|packages)\/[\w.-]+\/)?package\.json$/u;
/** Root agent instructions are documentation alone (Tier A) but never ride along in a Tier B change. */
const AGENT_RULES = /^(?:CLAUDE|AGENTS)\.md$/iu;
/** The manifest fields a Renovate dependency bump may change; any other difference is Tier C. */
const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
  "overrides",
] as const;
const VERDICT_LINE_START = /^Verdict:/iu;
const VERDICT_LINE = /^Verdict: approve$/u;
const DISPOSITIONS_HEADING = /^ {0,3}#{1,6}[ \t]*dispositions?\b/imu;
/** Phrases that mean the review has not happened yet or the value was never filled in. */
const PLACEHOLDER =
  /\b(?:pending|tbd|todo|placeholder)\b|\bto be (?:recorded|added|done|filled|completed|determined)\b|\bn\/a\b|\bnone yet\b|\bnot yet\b|\bwill be\b|\bfill(?:ed)? in\b/iu;
/**
 * A link to an issue comment or a pull request review. Review line comments (`#discussion_r<id>`) are not
 * accepted: post the record as an issue comment or a review. Every part is length-bounded, so the scan is linear.
 */
const RECORD_LINK =
  /https:\/\/github\.com\/([\w.-]{1,100})\/([\w.-]{1,100})\/pull\/(\d{1,9})#(issuecomment|pullrequestreview)-(\d{1,18})(?![\w-])/giu;
const MAX_LINKS = 3;
/** A comment body is at most 65,536 characters on GitHub; more than this is refused unread. */
const MAX_RECORD_LENGTH = 70_000;
const HEAD_LINE_START = /^Reviewed-head:/iu;
const HEAD_LINE = /^Reviewed-head: ([0-9a-f]{40})$/u;
/** Most merge commits whose parents are checked against the base; each costs one REST call. */
const MAX_MERGES = 20;
/** GitHub lists at most 250 commits per pull request. */
const COMMIT_CAP = 250;
const COMMIT_ATTEMPTS = 3;
const COMMIT_RETRY_DELAY_MS = 3000;

/** Removes HTML comments (GitHub hides them); an unterminated comment hides the rest, as it renders. */
export function stripComments(text: string): string {
  let result = "";
  let position = 0;
  for (;;) {
    const start = text.indexOf("<!--", position);
    if (start === -1) return result + text.slice(position);
    result += text.slice(position, start);
    const end = text.indexOf("-->", start + 4);
    if (end === -1) return result;
    position = end + 3;
  }
}

/** Heading level of each line (0 for none); lines inside fenced code blocks are never headings. */
export function headingLevels(lines: readonly string[]): number[] {
  const levels: number[] = [];
  let fence = "";
  for (const line of lines) {
    const marker = FENCE.exec(line)?.[1] ?? "";
    if (fence === "") {
      levels.push(marker === "" ? (HEADING.exec(line)?.[1]?.length ?? 0) : 0);
      fence = marker;
    } else {
      levels.push(0);
      const closes =
        line.trim() === marker && marker[0] === fence[0] && marker.length >= fence.length;
      if (closes) fence = "";
    }
  }
  return levels;
}

/**
 * The visible text under the first non-empty `Reviewer` heading, or "" when absent. A section ends at a
 * heading of the same or a higher level. Setext (underlined) headings are not supported.
 */
export function readReviewerValue(body: string): string {
  const lines = stripComments(body).split(/\r?\n/u);
  const levels = headingLevels(lines);
  for (const [start, line] of lines.entries()) {
    const level = levels[start] ?? 0;
    if (level === 0 || !REVIEWER_HEADING.test(line)) continue;
    let end = start + 1;
    while (end < lines.length && !((levels[end] ?? 0) > 0 && (levels[end] ?? 0) <= level)) end += 1;
    const value = lines
      .slice(start + 1, end)
      .join("\n")
      .trim();
    if (value !== "") return value;
  }
  return "";
}

/**
 * The visible `Reviewer` and `Reviewer pending` headings of a body (none in a code fence or an HTML comment),
 * the same two forms `review:post` rewrites and refuses to choose between.
 */
export function reviewerHeadings(body: string): {
  readonly total: number;
  readonly pending: boolean;
} {
  const lines = stripComments(body).split(/\r?\n/u);
  const levels = headingLevels(lines);
  let total = 0;
  let pending = false;
  for (const [index, line] of lines.entries()) {
    if ((levels[index] ?? 0) === 0) continue;
    const isPending = PENDING_HEADING.test(line);
    if (isPending || REVIEWER_HEADING.test(line)) total += 1;
    pending ||= isPending;
  }
  return { total, pending };
}

/** True only for markdown under `docs/` or at the repository root; an empty change is never docs-only. */
export function isDocsOnly(paths: readonly string[]): boolean {
  return paths.length > 0 && paths.every((path) => DOCS_PATH.test(path) && !path.includes(".."));
}

export type ReviewTier = "A" | "B" | "C";

/**
 * The review tier from the changed paths alone. `dependencyOnly` says whether a changed `package.json` differs
 * only in its dependency fields. A single Tier C path makes the whole change Tier C.
 */
export function reviewTier(
  paths: readonly string[],
  dependencyOnly: (path: string) => boolean,
): ReviewTier {
  if (isDocsOnly(paths)) return "A";
  const lowRisk = (path: string): boolean =>
    !path.includes("..") &&
    !path.includes("\\") &&
    ((DOCS_PATH.test(path) && !AGENT_RULES.test(path)) ||
      TEST_PATH.test(path) ||
      (TOOLING_SCRIPT.test(path) && !SENSITIVE_SCRIPT.test(path)) ||
      path === "bun.lock" ||
      (MANIFEST.test(path) && dependencyOnly(path)));
  return paths.length > 0 && paths.every(lowRisk) ? "B" : "C";
}

/** A manifest without its dependency fields, as comparable text; undefined when it is not a JSON object. */
function withoutDependencies(text: string): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined; // Not a manifest Renovate could have bumped: the caller treats it as Tier C.
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
  const rest: Record<string, unknown> = { ...parsed };
  for (const field of DEPENDENCY_FIELDS) delete rest[field];
  return JSON.stringify(rest);
}

/** True when two manifest texts are equal once the dependency fields are removed; unparsable text is not. */
export function sameExceptDependencies(before: string, after: string): boolean {
  const left = withoutDependencies(before);
  return left !== undefined && left === withoutDependencies(after);
}

/** Identity text left once links are removed; a bare link or a short placeholder carries none. */
function hasIdentityText(value: string): boolean {
  const text = value.replaceAll(/https?:\/\/\S+/giu, " ").replaceAll(/[^\p{L}\p{N}]+/gu, "");
  return text.length >= MIN_VALUE_LENGTH;
}

/** The pull request under check and the injected GitHub lookups. */
export interface ReviewContext {
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
  readonly head: string;
  readonly lookups: Lookups;
  /** Whether a changed `package.json` differs only in its dependency fields (see `reviewTier`). */
  readonly dependencyOnly: (path: string) => boolean;
  /** Pause between commit-list reads; injected so tests use no timers. */
  readonly sleep: (milliseconds: number) => Promise<void>;
}

interface RecordLink {
  readonly kind: RecordKind;
  readonly id: string;
}

const fail = (reason: string): ReviewerDecision => ({ ok: false, reason });

/** Links in the section, split into those on this pull request (first few, distinct) and a count of others. */
function readLinks(
  value: string,
  context: ReviewContext,
): { readonly own: RecordLink[]; readonly other: number } {
  const own: RecordLink[] = [];
  let other = 0;
  for (const match of value.matchAll(RECORD_LINK)) {
    const [, owner = "", repo = "", number = "", kind = "", id = ""] = match;
    const sameRepo =
      owner.toLowerCase() === context.owner.toLowerCase() &&
      repo.toLowerCase() === context.repo.toLowerCase();
    if (!sameRepo || Number(number) !== context.number) {
      other += 1;
      continue;
    }
    const recordKind: RecordKind =
      kind.toLowerCase() === "issuecomment" ? "issuecomment" : "pullrequestreview";
    const link = { kind: recordKind, id };
    const seen = own.some((known) => known.kind === link.kind && known.id === link.id);
    if (!seen && own.length < MAX_LINKS) own.push(link);
  }
  return { own, other };
}

/**
 * The one reviewed SHA in a record's text, or a failure reason when there is none, a malformed or a conflicting
 * one. A `Reviewed-head:` line must stand alone on its line: exact key, one space, 40 lowercase hex characters,
 * no trailing space. A line quoted inside a code fence still counts; anything that merely resembles one fails
 * closed.
 */
function readReviewedHead(text: string): { readonly sha: string } | { readonly reason: string } {
  if (text.length > MAX_RECORD_LENGTH)
    return { reason: "The linked comment or review is too large to read; shorten it." };
  const shas = new Set<string>();
  for (const line of text.split(/\r?\n/u)) {
    if (!HEAD_LINE_START.test(line)) continue;
    const sha = HEAD_LINE.exec(line)?.[1];
    if (sha === undefined)
      return {
        reason:
          'A "Reviewed-head:" line in the linked comment or review is malformed. Write exactly "Reviewed-head: " and 40 lowercase hexadecimal characters.',
      };
    shas.add(sha);
  }
  if (shas.size === 0)
    return {
      reason:
        'The linked comment or review has no "Reviewed-head: <40-character commit SHA>" line.',
    };
  const [sha = "", ...rest] = shas;
  return rest.length > 0
    ? { reason: 'The linked comment or review has conflicting "Reviewed-head:" lines.' }
    : { sha };
}

const status = (error: unknown): string =>
  error instanceof LookupError && error.status > 0 ? ` (HTTP ${error.status})` : "";

/**
 * Whether the reviewed commit binds to the head: it is the head, or every pull request commit after it is a
 * merge whose first parent is already such a commit and whose other parents are ancestors of the base.
 * Returns a failure reason, or "" when bound.
 */
async function bindingFailure(
  reviewed: string,
  context: ReviewContext,
  commits: readonly PrCommit[],
): Promise<string> {
  const known = new Set(commits.map((commit) => commit.sha));
  if (!known.has(reviewed))
    return "The reviewed commit is not a commit of this pull request (or the pull request has more than 250 commits).";
  if (!known.has(context.head))
    return commits.length >= COMMIT_CAP
      ? "The pull request has 250 or more commits and GitHub lists at most 250, so the head cannot be checked."
      : "GitHub does not list the pull request head yet (it can lag a push). Re-run the check.";
  if (reviewed === context.head) return "";
  const children = new Map<string, string[]>();
  for (const commit of commits)
    for (const parent of commit.parents)
      children.set(parent, [...(children.get(parent) ?? []), commit.sha]);
  const after = new Set<string>();
  const queue = [reviewed];
  for (let next = queue.shift(); next !== undefined; next = queue.shift())
    for (const child of children.get(next) ?? [])
      if (!after.has(child)) {
        after.add(child);
        queue.push(child);
      }
  if (!after.has(context.head))
    return "The reviewed commit is not an ancestor of the pull request head.";
  const content =
    "The pull request has commits after the reviewed commit that are not merges of base commits only. Review the new head and record its SHA.";
  let merges = 0;
  for (const commit of commits) {
    if (!after.has(commit.sha)) continue;
    const [first = "", ...others] = commit.parents;
    if (others.length === 0 || (first !== reviewed && !after.has(first))) return content;
    merges += 1;
    if (merges > MAX_MERGES)
      return "Too many merge commits follow the reviewed commit to check; review the new head.";
    for (const parent of others) {
      let ancestor: boolean;
      try {
        ancestor = await context.lookups.isBaseAncestor(parent);
      } catch (error) {
        return `Could not compare a merge parent with the base branch${status(error)}.`;
      }
      if (!ancestor) return content;
    }
  }
  return "";
}

/** The record shape a tier needs, beyond the `Reviewed-head` line; "" when it is met. */
function shapeFailure(text: string, tier: ReviewTier): string {
  // Tier A needs no record; one given anyway is still checked for its head binding above.
  if (tier === "A") return "";
  if (tier === "C")
    return DISPOSITIONS_HEADING.test(text)
      ? ""
      : "This change is Tier C (product, contract, workflow, security gate or settings paths), so the linked comment or review needs the full record: the report and a Dispositions heading.";
  const verdicts = text.split(/\r?\n/u).filter((line) => VERDICT_LINE_START.test(line));
  if (verdicts.length === 0)
    return 'This change is Tier B; the linked comment or review needs a "Verdict: approve" line (or the change is not approved yet).';
  return verdicts.every((line) => VERDICT_LINE.test(line))
    ? ""
    : 'A "Verdict:" line in the linked comment or review is not exactly "Verdict: approve".';
}

/** Checks one linked record against this pull request: its owner, its `Reviewed-head` line, the binding and the shape. */
async function recordFailure(
  link: RecordLink,
  context: ReviewContext,
  tier: ReviewTier,
): Promise<string> {
  const what = link.kind === "issuecomment" ? "comment" : "review";
  let record: RecordText;
  try {
    record = await context.lookups.record(link.kind, link.id);
  } catch (error) {
    return `Could not read the linked ${what} on this pull request${status(error)}. Check that it exists (a deleted one fails).`;
  }
  const expected = `https://api.github.com/repos/${context.owner}/${context.repo}/${
    link.kind === "issuecomment" ? "issues" : "pulls"
  }/${context.number}`;
  if (record.target !== expected) return `The linked ${what} does not belong to this pull request.`;
  const reviewed = readReviewedHead(record.body);
  if ("reason" in reviewed) return reviewed.reason;
  const commits = await readCommits(context);
  if (typeof commits === "string") return commits;
  return (await bindingFailure(reviewed.sha, context, commits)) || shapeFailure(record.body, tier);
}

/**
 * The pull request commits. GitHub can lag a push, so while the head is not listed and the list is under the
 * cap, the read is retried (3 attempts, 2 pauses of 3 s through the injected `sleep`). Returns a failure
 * reason (a string) when a read fails.
 */
async function readCommits(context: ReviewContext): Promise<readonly PrCommit[] | string> {
  let commits: readonly PrCommit[] = [];
  for (let attempt = 1; attempt <= COMMIT_ATTEMPTS; attempt += 1) {
    try {
      commits = await context.lookups.commits();
    } catch (error) {
      return `Could not read the pull request commits${status(error)}.`;
    }
    if (commits.length >= COMMIT_CAP || commits.some((commit) => commit.sha === context.head))
      break;
    if (attempt < COMMIT_ATTEMPTS) await context.sleep(COMMIT_RETRY_DELAY_MS);
  }
  return commits;
}

export async function evaluateReviewer(
  body: string | null | undefined,
  changedPaths: readonly string[],
  context: ReviewContext,
): Promise<ReviewerDecision> {
  const headings = reviewerHeadings(body ?? "");
  if (headings.total > 1)
    return fail(
      'The pull request body has more than one Reviewer section (a "Reviewer" or "Reviewer pending" heading). Keep exactly one; `bun run review:post` refuses a body with two.',
    );
  const value = readReviewerValue(body ?? "");
  if (value === "" && headings.pending)
    return {
      ok: false,
      pending: true,
      reason:
        'The "Reviewer pending" section is still in the pull request body: no independent review record exists yet. Post the record with `bun run review:post` (docs/agents/workflow.md); the check stays pending and the merge blocked until then.',
    };
  if (value === "")
    return {
      ok: false,
      reason:
        'The "Reviewer" section of the pull request body is missing or empty. Record the reviewer agent definition and a link to the comment or review on this pull request that holds the disposition (docs/agents/workflow.md).',
    };
  // Paths only: nothing in the body (or a label, which is never read) can lower the tier.
  const tier = reviewTier(changedPaths, context.dependencyOnly);
  if (MARKER.test(value))
    return tier === "A"
      ? { ok: true, reason: "Documentation-only change; no independent reviewer required." }
      : {
          ok: false,
          reason:
            'The "none (docs only)" marker is allowed only when every changed file is markdown under docs/ or at the repository root.',
        };
  if (PLACEHOLDER.test(value) || !hasIdentityText(value))
    return {
      ok: false,
      reason:
        'The "Reviewer" section is a placeholder or has no identity text. Name the reviewer agent or person; do not write that the review is pending.',
    };
  const { own, other } = readLinks(value, context);
  if (own.length === 0)
    return fail(
      other > 0
        ? 'The "Reviewer" section links only to other pull requests or repositories. Link a comment or review on this pull request.'
        : 'The "Reviewer" section has no link to a comment or review on this pull request. Add https://github.com/<owner>/<repo>/pull/<number>#issuecomment-<id> or #pullrequestreview-<id>; a #<number> or a session or run token no longer counts.',
    );
  let firstFailure = "";
  for (const link of own) {
    const failure = await recordFailure(link, context, tier);
    if (failure === "")
      return {
        ok: true,
        reason: `Tier ${tier} reviewer record found on this pull request and bound to the reviewed head (authenticity is not proven).`,
      };
    firstFailure ||= failure;
  }
  return fail(firstFailure);
}

/** The environment for the git subprocess: no GIT_* redirects and never a GitHub token (GH_TOKEN or GITHUB_TOKEN). */
export function gitProcessEnv(
  base: Readonly<Record<string, string | undefined>> = process.env,
): Record<string, string> {
  const env = cleanGitEnv(base);
  delete env["GH_TOKEN"];
  delete env["GITHUB_TOKEN"];
  return env;
}

/** Changed paths from the merge base to the head; fails visibly when git cannot answer. */
export function gitChangedPaths(base: string, head: string, cwd?: string): string[] {
  // --no-renames lists the old path of a move too, so a code file renamed into docs/ still counts as code.
  const result = spawnSync(
    "git",
    ["diff", "--name-only", "--no-renames", "-z", `${base}...${head}`, "--"],
    { encoding: "utf8", shell: false, env: gitProcessEnv(), ...(cwd === undefined ? {} : { cwd }) },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`git diff failed: ${result.stderr.trim()}`);
  return result.stdout.split("\0").filter((path) => path !== "");
}

/**
 * Whether `path` differs between the merge base and the head only in its dependency fields. A file missing on
 * either side, or any git failure, answers false, which only ever raises the tier to C.
 */
export function gitDependencyOnly(base: string, head: string, path: string, cwd?: string): boolean {
  const git = (...args: string[]) =>
    spawnSync("git", args, {
      encoding: "utf8",
      shell: false,
      env: gitProcessEnv(),
      ...(cwd === undefined ? {} : { cwd }),
    });
  const mergeBase = git("merge-base", base, head);
  if (mergeBase.status !== 0) return false;
  const before = git("show", `${mergeBase.stdout.trim()}:${path}`);
  const after = git("show", `${head}:${path}`);
  return (
    before.status === 0 && after.status === 0 && sameExceptDependencies(before.stdout, after.stdout)
  );
}

export interface Deps {
  readonly changedPaths: (base: string, head: string) => string[];
  readonly dependencyOnly: (base: string, head: string, path: string) => boolean;
  readonly log: (message: string) => void;
  readonly error: (message: string) => void;
  readonly lookups: (pull: PullRef, token: string) => Lookups;
  readonly sleep: (milliseconds: number) => Promise<void>;
  /** Writes one step output (`name=value`) for the workflow job that publishes the check run. */
  readonly output: (name: "decision" | "summary", value: string) => void;
}

const SHA = /^[0-9a-f]{40}$/u;
/** Each part starts with a word character, so `.` and `..` can never form a path segment. */
const REPOSITORY = /^(\w[\w.-]{0,99})\/(\w[\w.-]{0,99})$/u;
const PR_NUMBER = /^[1-9]\d{0,8}$/u;
const realFetch: FetchJson = (url, init) => fetch(url, init);

/**
 * Process entry. The body arrives in `PR_BODY`, never on a command line or in script text. `GH_TOKEN`
 * (`github.token`, read-only) is used only as a request header and is never printed. The decision (pass, fail or
 * pending) and its fixed one-line reason go to the file named by `GITHUB_OUTPUT`.
 */
export async function reviewerRecordMain(
  env: Readonly<Record<string, string | undefined>>,
  deps: Deps = {
    changedPaths: (base, head) => gitChangedPaths(base, head),
    dependencyOnly: (base, head, path) => gitDependencyOnly(base, head, path),
    log: (m) => console.log(m),
    error: (m) => console.error(m),
    lookups: (pull, token) => createLookups(realFetch, token, pull),
    sleep: delay,
    output: (name, value) => appendFileSync(env["GITHUB_OUTPUT"] ?? "", `${name}=${value}\n`),
  },
): Promise<void> {
  try {
    const base = env["BASE_SHA"] ?? "";
    const head = env["HEAD_SHA"] ?? "";
    if (!SHA.test(base) || !SHA.test(head))
      throw new Error("BASE_SHA and HEAD_SHA must be full commit ids");
    const repository = REPOSITORY.exec(env["REPOSITORY"] ?? "");
    const number = env["PR_NUMBER"] ?? "";
    const token = env["GH_TOKEN"] ?? "";
    if (repository === null || !PR_NUMBER.test(number) || token === "" || !env["GITHUB_OUTPUT"])
      throw new Error("REPOSITORY, PR_NUMBER, GH_TOKEN and GITHUB_OUTPUT must be set");
    const [, owner = "", repo = ""] = repository;
    const pull = { owner, repo, number: Number(number), base };
    const decision = await evaluateReviewer(env["PR_BODY"], deps.changedPaths(base, head), {
      ...pull,
      head,
      lookups: deps.lookups(pull, token),
      dependencyOnly: (path) => deps.dependencyOnly(base, head, path),
      sleep: deps.sleep,
    });
    // The decision goes to the workflow's `finish` job, which alone completes the check run (planning#211):
    // pending leaves it in progress, so a PR with no record yet is neither green nor red and cannot merge.
    deps.output("decision", decision.pending ? "pending" : decision.ok ? "pass" : "fail");
    deps.output("summary", decision.reason);
    if (decision.ok || decision.pending) deps.log(decision.reason);
    else {
      deps.error(decision.reason);
      process.exitCode = 1;
    }
  } catch (error) {
    deps.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

if (import.meta.main) await reviewerRecordMain(process.env);
