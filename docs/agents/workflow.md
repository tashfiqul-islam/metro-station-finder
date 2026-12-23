# Workflow

Read when: preparing or implementing a ticket, opening or reviewing a PR, committing as an agent, or naming a release.

## Rules

### Tickets and PRs

- A ticket is Ready when it links its spec or decision, is one verifiable slice, and has acceptance checks that fail on base. Prepare tickets with [skills](skills.md), the [tracker](tracker.md) and the [ticket template](../templates/ticket.md).
- One ticket, one PR, one isolated worktree. No unrelated cleanup. The PR body is the record: base, head, commands run and not run, results, gaps.
- Owner rule: ticket PRs target `main`, the only integration branch; the legacy app is on `legacy-master` ([ADR-0008](../adr/0008-default-branch-switch.md)). Merge only under explicit ticket authorization. Done needs a verified merge; a release needs a tag and deployment smoke.
- Update an open PR from its base only to resolve a conflict; the ruleset does not require an up-to-date branch ([quality gates](quality-gates.md)).

### Independent review

- Only a PR that touches `apps/`, `packages/` or `e2e/` needs a record, unless Renovate opened it and it changes only Renovate-managed files (lockfile, manifests, mise, hk, workflow pins). A PR that needs a record gets an independent review; every PR needs green `Quality gates`. The owner's merge is the owner review.
- The reviewer works in a fresh, different session with read-only tools and follows the [checklist](review-checklist.md), which sets its inputs.
- Reports are leads. Verify each finding, then record one disposition: fixed (commit), disproved (evidence), accepted (reason, who) or deferred (ticket). Fix or disprove Critical findings. Important ones may be accepted or deferred with a reason. Merge only with dispositions recorded and hosted checks green. After each merge, read the `main` push run of `Quality gates`: a non-product change skips the browser jobs.
- The record is a PR review the coordinator posts with `bun run review:post <pr> <reviewed-head> <report file> <agent>`: the report, which must hold the line `Verdict: approve`, then `Reviewed-head: <40-char SHA>`. The check reads the owner's newest review whose head line names the PR head, or a commit followed only by base merges ("Update branch"): approve passes, another verdict fails, none keeps the status pending, blocking merge. A new content commit needs a new review. The owner reviews fork PRs by hand (read-only token).

### Attribution

- Agent commits end with a blank line and `Co-Authored-By: <agent name and model> <noreply@anthropic.com>`; agent PR bodies end with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`. Agents never add `Signed-off-by`.
- Merge commits are the default; a squash merge of agent commits must keep the trailer.

### Releases

- Tags are SemVer `v<major>.<minor>.<patch>[-<prerelease>]`, no leading zeros, no `+build`; the GitHub release is titled `Metro Station Finder vX.Y.Z` with the tag's string. `package.json` versions stay `0.0.0`. The first rebuild release is `v1.0.0`. An HTTP contract or documented behavior change is MAJOR.
- A stable tag points at a `main` commit that passed `Quality gates`. Never move or reuse a published tag; retract a faulty release with `gh release delete <tag> --cleanup-tag` and release the next number.
- The owner chooses the version and does every release write; agents never tag or release. Procedure ([ADR-0027](../adr/0027-github-native-releases.md)): signed tag, `production-deploy` green, then draft from the tag with `--verify-tag`, write the notes, publish ([runbook](../runbooks/cutover-runbook.md) steps 3 to 5).
- Owner rule: every release ships a version poster, `docs/assets/releases/vX.Y.Z-poster.png` (light) and `vX.Y.Z-poster-dark.png`, made from the template `docs/assets/releases/v1.0.0-poster.html` (no network references, no keys) and shown at the top of the notes; its title reads `Metro Station Finder vX.Y.Z`. The notes are a hand-written summary by feature area: no commit or PR list and no private ticket references.

## Enforced by

- `scripts/ci/reviewer-record.ts`: exempts PRs outside `apps/`, `packages/` and `e2e/` and Renovate-managed-files-only Renovate PRs, keeps the `Reviewer record` status pending until an approving record bound to the head exists, and fails another verdict.
- `scripts/ci/commit-message.ts`: rejects non-Conventional subjects and an AI-agent `Signed-off-by`. Extend its identity list only with a test.
- `checkDeployRequest` (`scripts/release/production.ts`): only a stable `vX.Y.Z` tag or `main` deploys production.

## Read more

- [ADR-0027](../adr/0027-github-native-releases.md) releases; [ADR-0038](../adr/0038-right-sized-pr-workflow.md) review tiers.
