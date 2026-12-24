# ADR-0038: A pull request workflow sized for one maintainer

- Status: Accepted
- Date: 2026-12-16

## Context

Review effort should go where a mistake reaches riders. Agents write much of the code, so product changes need a second, independent read.

## Decision

1. Only a pull request that touches `apps/`, `packages/` or `e2e/` needs an independent review, unless Renovate opened it and it changes only the files Renovate manages.
2. The review is working practice, noted in one line in the pull request. No check enforces it: a check could prove only that a note was posted, not that a review ran. The steps are in [workflow](../agents/workflow.md#independent-review).
3. Tracker fields and milestones are optional. A pull request still names its ticket.
4. Renovate rebases only on a conflict, so a reviewed commit stays the head. Patch and minor updates of development dependencies, Actions and tools, and lockfile maintenance, merge themselves once the required checks pass. Major updates and runtime dependencies are merged by hand.

## Consequences

- Docs, scripts, workflows and tool settings merge on green checks alone.

Enforced by: `scripts/ci/independent-review.test.ts` keeps the reviewer read-only; the rest is practice.
