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
  8. Screenshots: a change to `apps/web/public/screenshots/` follows the privacy rules in [brand](../product/brand.md#change-an-asset) (station-id trip only, off-origin requests and service workers blocked, no position, no Google map).
- Rank findings Critical (blocks merge), Important (fix before merge) or Minor (optional), each with file, line, evidence and why it matters. State what was verified and what could not be. Never claim an unperformed check.
- Record: end the report with the line `Verdict: approve` when no Critical finding stands. Subagents are read-only, so the coordinator posts the report; [workflow](workflow.md#independent-review) owns the record format, the dispositions and which PRs need one. The check proves an approving record bound to the reviewed head exists, not that a review ran.

## Enforced by

- `scripts/ci/reviewer-record.ts`: see [workflow](workflow.md#enforced-by).
- `scripts/ci/independent-review.test.ts`: fails if the reviewer definition gains write tools.

## Read more

- [Workflow](workflow.md), [ADR-0038](../adr/0038-right-sized-pr-workflow.md), [untrusted input](untrusted-input.md).
