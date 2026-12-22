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
- Record: end the report with the line `Verdict: approve` when no Critical finding stands. Subagents are read-only, so the coordinator posts it as a PR review with `bun run review:post <pr> <reviewed-head> <report file> <agent>`, which adds `Reviewed-head: <SHA>` and refuses a report without that verdict ([workflow](workflow.md#independent-review)). The check proves an approving record bound to the reviewed head exists, not that a review ran.
- A report is a set of leads: verify each finding against the code and record one disposition per finding ([workflow](workflow.md)).

## Enforced by

- `scripts/ci/reviewer-record.ts`: keeps the status pending (merge blocked) until the owner's approving review record names the head, and fails another verdict; PRs outside `apps/`, `packages/` and `e2e/`, and Renovate PRs changing only Renovate-managed files, pass.
- `scripts/ci/independent-review.test.ts`: fails if the reviewer definition gains write tools.

## Read more

- [Workflow](workflow.md), [ADR-0038](../adr/0038-right-sized-pr-workflow.md), [untrusted input](untrusted-input.md).
