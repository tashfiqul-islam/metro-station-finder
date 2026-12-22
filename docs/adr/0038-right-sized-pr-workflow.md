# ADR-0038: Right-size the pull request workflow for one maintainer

- Status: Accepted
- Date: 2026-12-16
- Amends: ADR-0004 (the ruleset no longer requires up-to-date branches)

## Context

The project has one maintainer, and the review process had outgrown that: placeholder records showed red, tests-only changes needed a record, every ticket required tracker fields nothing reads, and Renovate rewrites its pull request bodies, so a record kept in the body did not survive. The `main` ruleset requires `Reviewer record`, a commit status posted by `.github/workflows/reviewer-record.yml`, with branches up to date.

## Decision

1. **Who needs a record.** Only a pull request that touches `apps/`, `packages/` or `e2e/` gets an independent review, unless Renovate opened it and it changes only Renovate-managed files. Docs, scripts, workflows and tool config need none.
2. **One record format.** The record is a pull request review posted with `bun run review:post`: the report with `Verdict: approve`, then `Reviewed-head: <40-char SHA>`. An approving review bound to the head passes, another verdict fails, none keeps the status pending, which blocks the merge. The rules are in the [workflow guide](../agents/workflow.md#independent-review).
3. **Tracker fields and milestones are optional.** A pull request still names its ticket; Status moves by hand ([tracker](../agents/tracker.md)).
4. **Renovate.** `.github/renovate.json5` sets `prFooter` to the template sections. `rebaseWhen: "conflicted"` keeps the reviewed head stable; update a behind branch with `gh pr update-branch` just before merging. Patch and minor updates of devDependencies, Actions and tools, and lockfile maintenance, automerge through GitHub auto-merge once the required checks pass. The ruleset no longer requires branches to be up to date, so `conflicted` does not stall them, and these pull requests need no record.

## Consequences

- A pull request outside `apps/`, `packages/` and `e2e/` merges on green checks without independent review.
- Ticking Renovate's rebase checkbox recreates the branch; a non-exempt Renovate pull request then needs a new review.
- The release scope reads the Release field, which the owner sets by hand.

Enforced by: `scripts/ci/reviewer-record.test.ts`, `scripts/ci/post-review.test.ts`, `scripts/ci/reviewer-record-workflow.test.ts`.

## Amendments

- 2026-12-22, planning#320: the tracker workflows were deleted.
- 2026-12-22, planning#322: one record format, with no tiers.
- 2026-12-22, planning#326: Renovate automerges non-major updates; the ruleset stopped requiring up-to-date branches.
- 2026-12-22, planning#328: a record is needed only for `apps/`, `packages/` and `e2e/` changes.
