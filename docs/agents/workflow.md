# Workflow

Read when: preparing or implementing a ticket, opening or reviewing a PR, committing as an agent, or naming a release.

## Rules

### Tickets and PRs

- A ticket is Ready when it links its specification or decision, is one verifiable slice, and has acceptance checks that fail on base ([skills](skills.md), [tracker](tracker.md)).
- One ticket, one PR, one isolated worktree. No unrelated cleanup. The PR body is the record: commands run and not run, results, gaps.
- PRs target `main`, the only integration branch ([ADR-0008](../adr/0008-default-branch-switch.md)). Merge only when the ticket authorizes it. Done needs a verified merge; a release needs a tag and a smoked deployment.
- Update an open PR from its base only to resolve a conflict.

### Independent review

- Only a PR that touches `apps/`, `packages/` or `e2e/` needs a review record, unless Renovate opened it and it changes only the files Renovate manages (lockfile, manifests, mise, hk, workflow pins). Every PR needs green `Quality gates`. The owner's merge is the owner's review.
- The reviewer works in a fresh, different session with read-only tools and follows the [checklist](review-checklist.md).
- Reports are leads. Verify each finding, then record what was done: fixed (commit), disproved (evidence), accepted (reason, who) or deferred (ticket). Fix or disprove Critical findings; Important ones may be accepted or deferred with a reason. Merge only with these recorded and hosted checks green, then read the `main` run.
- The record is a PR review that the coordinator posts with `bun run review:post <pr> <reviewed-head> <report file> <agent>`. The report must hold the line `Verdict: approve`; the script adds `Reviewed-head: <40-char SHA>`. The check reads the owner's newest review that names the PR head, or a commit followed only by merges of the base. A new content commit needs a new review. The owner reviews fork PRs by hand.

### Attribution

- Agent commits end with a blank line and `Co-Authored-By: <agent name and model> <noreply@anthropic.com>`; agent PR bodies end with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`. Agents never add `Signed-off-by`.
- Merge commits are the default; a squash merge of agent commits must keep the trailer.

### Releases

- Tags are SemVer `v<major>.<minor>.<patch>[-<prerelease>]`, with no leading zeros and no `+build`. `package.json` versions stay `0.0.0`. A change to the HTTP contract or to documented behavior is a major version.
- A stable tag points at a `main` commit that passed `Quality gates`. Never move or reuse a published tag; retract a faulty release and ship the next number.
- The owner chooses the version and does every release write; agents never tag or release ([ADR-0027](../adr/0027-github-native-releases.md)). The steps are in the [deploy runbook](../runbooks/deploy-runbook.md#release).
- Every release is titled `Metro Station Finder vX.Y.Z` and ships a poster with the same title in light and dark. Its notes are a hand-written summary by feature area: no commit or PR list and no private ticket references.

## Enforced by

- `scripts/ci/reviewer-record.ts`: a missing or failing review record on a PR that needs one.
- `scripts/ci/commit-message.ts`: a subject that is not a Conventional Commit, or an AI agent's `Signed-off-by`. Extend its identity list only with a test.
- `checkDeployRequest` (`scripts/release/production.ts`): a production deploy of anything but a stable `vX.Y.Z` tag or `main`.

## Read more

- [ADR-0038](../adr/0038-right-sized-pr-workflow.md), [quality gates](quality-gates.md).
