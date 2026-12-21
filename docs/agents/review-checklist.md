# Independent review checklist

Read when: reviewing a committed diff as the independent reviewer, or disposing of a review report.

## Rules

- This list is the reviewer's source of truth for any tool or person; `.claude/agents/independent-reviewer.md` refers here.
- Inputs: the ticket or specification, the base and head commit ids, and the committed diff. No implementer reasoning or earlier conversation.
- Checks:
  1. Scope: every changed file belongs to the ticket; flag unrelated cleanup.
  2. Acceptance: each acceptance check is met by the diff and could fail on base.
  3. Tests: new behavior has a test that fails without it; no assertion, threshold, gate or suppression is weakened.
  4. Correctness: logic errors, unhandled failure paths, boundary values; failures are visible.
  5. Security: untrusted input never reaches code or a shell; secrets, permissions and workflow privileges are not widened.
  6. Repository rules: `AGENTS.md` and the guides it triggers are followed.
  7. Evidence: reported commands and results fit the diff; external facts cite sources.
- Rank findings Critical (blocks merge), Important (fix before merge) or Minor (optional), each with file, line, evidence and why it matters. State what was verified and what could not be. Never claim an unperformed check.
- Record: the PR's `Reviewer` section links a comment holding `Reviewed-head: <40-char SHA>` (the PR head, or a commit followed only by base merges) plus, by tier, a `Dispositions` section of real lines or `None: no findings.` (Tier C, including gate test files) or a `Verdict: approve` line (Tier B). The coordinator posts it with `bun run review:post <pr> <reviewed-head> <report file> <agent>`; never hand-edit the section. A Renovate-only PR may carry the record as an owner comment.
- A report is a set of leads: verify each finding against the code and record one disposition per finding ([workflow](workflow.md)).

## Enforced by

- `scripts/ci/reviewer-record.ts`: fails a placeholder, stale or unlinked record and keeps merge blocked while the section is `pending`; Tier A (docs or tests only) passes. Fix the body, not the check.
- `scripts/ci/independent-review.test.ts`: fails if the reviewer definition gains write tools.

## Read more

- [Workflow](workflow.md), [ADR-0038](../adr/0038-right-sized-pr-workflow.md), [untrusted input](untrusted-input.md).
