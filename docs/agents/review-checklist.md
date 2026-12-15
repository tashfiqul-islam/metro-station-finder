# Independent review checklist

Read when: reviewing a committed diff as the independent reviewer, or disposing of a review report.

## Rules

- Tool-neutral source of truth for the reviewer in [independent review](workflow.md#independent-review). `.claude/agents/independent-reviewer.md` refers here; any other tool or a human follows the same list.
- Inputs: the ticket or specification (acceptance checks and exclusions), base and head commit ids, and the committed diff. Nothing else: no implementer reasoning, summary of intent or earlier conversation.
- Checks:
  1. Scope: every changed file belongs to the ticket; flag unrelated cleanup and anything in an excluded area.
  2. Acceptance: each acceptance check is met by something in the diff and could fail on base; name any that is not met or not testable.
  3. Tests: new behavior has a test that fails without the change; assertions, thresholds, gates and suppressions are not weakened or removed.
  4. Correctness: logic errors, unhandled failure paths and boundary values; failures are visible, not swallowed.
  5. Security: untrusted input (PR text, external data) is never interpolated into code or shell; secrets, permissions and workflow privileges are not widened.
  6. Repository rules: `AGENTS.md` and the guidance it triggers are followed; claims are labelled Confirmed, Inferred or Unknown.
  7. Evidence: reported commands and results are plausible for the diff; external facts cite sources with dates.
- Report findings ranked Critical (breaks correctness, security or a gate; blocks merge), Important (fix before merge) or Minor (optional). Each has file and line, quoted or described evidence and why it matters. State Verified (what and how) and Could not verify (what and why). Never claim a check that was not performed.
- Reviewer record: the PR's `Reviewer` section links a comment or review on this PR holding `Reviewed-head: <40-char SHA>`: the PR head, or a commit followed only by base merges (content not inspected). The record also needs, by [tier](workflow.md#independent-review), a `Dispositions` section with a line of real text and no placeholder, bare `none`, `-`, `TBC` or `n/a` line (C); a clean review writes `None: no findings.`, and a severity label or finding id cannot hide a placeholder. Gate test files (`GATE_TEST_FILES` in `scripts/ci/reviewer-record.ts`) are Tier C. On a `renovate[bot]` PR touching only Renovate's files, the record may be an owner comment instead of the body, because Renovate rewrites its body ([ADR-0038](../adr/0038-right-sized-pr-workflow.md)), or a `Verdict: approve` line (B); `review:post` refuses a report without one. Subagents are read-only, so the coordinator runs `bun run review:post <pr> <reviewed-head> <report file> <agent>` (dispositions in the file). It posts the comment and rewrites the section; never hand-edit it. The check cannot tell who posted or edited the record. It proves a disposition record bound to the reviewed head exists, not that a review ran; follow the linked output and disposition.
- Disposition: a report is a set of leads. The orchestrator verifies each finding against the code and records one disposition per finding, as the [workflow](workflow.md#independent-review) defines.

## Enforced by

- `scripts/ci/reviewer-record.ts`: fails a PR with a placeholder, stale or unlinked `Reviewer` record and keeps the status pending (merge blocked) while the Reviewer section is `pending`; Tier A (docs or tests only) passes. Fix the body, not the check.
- `scripts/ci/independent-review.test.ts`: fails if the reviewer definition gains write tools.

## Read more

- [Workflow](workflow.md#independent-review), [untrusted input](untrusted-input.md).
