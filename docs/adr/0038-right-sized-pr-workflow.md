# ADR-0038: Right-size the pull request workflow for one maintainer

- Status: Accepted
- Date: 2026-12-16

## Context

The project has one maintainer, and the review process had outgrown that. A pull request opened from the template showed a red `Reviewer record` failure until its record was posted. Tests-only changes needed an independent record. Every ticket required tracker fields nothing reads. Renovate rewrites its pull request bodies, so a record kept in the body did not survive. The `main` ruleset requires `Reviewer record`, a commit status posted by `.github/workflows/reviewer-record.yml`, to be `success`, with branches up to date.

## Decision

1. **Pending is pending, not red.** A Tier B or C pull request whose Reviewer section starts with `pending` gets commit status `pending`. The merge stays blocked until `bun run review:post` writes a real record. Any other placeholder fails.
2. **Tiers.** Tier A (no record) is markdown under `docs/` or at the root, `e2e/`, `apps/web/test-support/` and `*.test.ts(x)` under `apps/` or `packages/`. Tier B is a dependency bump (`bun.lock` with version-only `package.json` changes). Everything else is Tier C, including workflows, CI and gate scripts, configuration, `.claude/`, `AGENTS.md` and `CLAUDE.md`. Test files listed in `GATE_TEST_FILES` in `scripts/ci/reviewer-record.ts` stay Tier C.
3. **Tracker fields and milestones are optional.** A pull request still names its ticket.
4. **Both tracker workflows stay** (`tracker-start.yml`, `tracker-sync.yml`); merging them would weaken the bot and fork rule in `scripts/ci/workflow-policy.ts`.
5. **Renovate.** `.github/renovate.json5` sets `prFooter` to the template sections, with standing ticket planning#289. For a `renovate[bot]` pull request that changes only files Renovate manages, the check also reads the owner's newest comments with a `Reviewed-head:` line, under the same binding checks as a linked record. An Action SHA bump stays Tier C. `rebaseWhen: "conflicted"` keeps the reviewed head stable; update a behind branch with `gh pr update-branch` just before merging. No automerge.
6. **A clean review** is the exact line `None: no findings.`; a bare `None` or a labelled placeholder fails.

## Consequences

- A tests-only or docs-only pull request merges on green checks, so a test change can weaken an ordinary assertion without independent review. Revisit if that happens.
- Ticking Renovate's rebase checkbox recreates the branch and needs a new review.
- The release scope reads the Release field, which the owner sets by hand.

Enforced by: `scripts/ci/reviewer-record.test.ts`, `scripts/ci/reviewer-lookups.test.ts`, `scripts/ci/post-review.test.ts`, `scripts/ci/reviewer-record-workflow.test.ts`, `scripts/policy/renovate-config.test.ts`, `scripts/policy/ui-docs.test.ts`. See [workflow](../agents/workflow.md).
