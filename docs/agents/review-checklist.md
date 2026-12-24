# Independent review checklist

Read when: reviewing a committed diff as the independent reviewer, or handling a review report.

## Rules

- This list is the reviewer's source of truth, for any tool or person; `.claude/agents/independent-reviewer.md` refers here.
- Inputs: the ticket or specification, the base and head commits, and the committed diff. No implementer reasoning or earlier conversation.
- Checks:
  1. Scope: every changed file belongs to the ticket; flag unrelated cleanup.
  2. Acceptance: the diff meets each acceptance check, and each check could fail on base.
  3. Tests: new behavior has a test that fails without it; no assertion, threshold, gate or suppression is weakened.
  4. Correctness: logic errors, unhandled failures, boundary values; failures are visible.
  5. Security: untrusted input never reaches code or a shell; secrets, permissions and workflow privileges are not widened.
  6. Repository rules: `AGENTS.md` and the guides it triggers are followed.
  7. Evidence: reported commands and results fit the diff; outside facts cite sources, and a station or fare change names its source URL in the pull request.
  8. Screenshots: a change to `apps/web/public/screenshots/` follows the privacy rules in [brand](../product/brand.md#change-an-asset).
- Rank findings Critical (blocks merge), Important (fix before merge) or Minor (optional), each with file, line, evidence and why it matters. Say what was verified and what could not be. Never claim a check you did not do.
- End the report with the line `Verdict: approve` when no Critical finding stands. Reviewers are read-only, so the coordinator notes the result in the pull request ([workflow](workflow.md#independent-review)).

## Enforced by

- `scripts/ci/independent-review.test.ts`: the reviewer definition gains a write tool.
