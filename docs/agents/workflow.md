# Workflow

Read when: preparing or implementing a ticket, opening or reviewing a PR, committing as an agent, or naming a release.

## Rules

### Tickets and PRs

- A ticket is Ready when it links its spec or decision, is one verifiable slice, and has acceptance checks that fail on base. Prepare tickets with [skills](skills.md), the [tracker](tracker.md) and the [ticket template](../templates/ticket.md).
- One ticket, one PR, one isolated worktree. No unrelated cleanup. The PR body is the record: base, head, commands run and not run, results, gaps.
- Owner rule: ticket PRs target `main`, the only integration branch; the legacy app is on `legacy-master` ([ADR-0008](../adr/0008-default-branch-switch.md)). Merge only under explicit ticket authorization. Done needs a verified merge; a release needs a tag and deployment smoke.
- Update an open PR from its base only when GitHub reports it behind and you are about to merge.

### Independent review

- Docs-only changes (markdown under `docs/` or at the root), editor-only changes (`.vscode/settings.json`, `.vscode/extensions.json`, `.editorconfig`) and Renovate PRs that change only Renovate-managed files (lockfile, manifests, mise, hk, workflow pins) need no record. Every other PR gets an independent review; all need green `Quality gates`. The owner's merge is the owner review.
- The reviewer works in a fresh, different session with read-only tools and follows the [checklist](review-checklist.md), which sets its inputs.
- Reports are leads. Verify each finding, then record one disposition: fixed (commit), disproved (evidence), accepted (reason, who) or deferred (ticket). Fix or disprove Critical findings. Important ones may be accepted or deferred with a reason. Merge only with dispositions recorded and hosted checks green. After each merge, read the `main` push run of `Quality gates`: a PR with no web path runs Chromium only.
- The record is a PR review the coordinator posts with `bun run review:post <pr> <reviewed-head> <report file> <agent>`: the report, which must hold the line `Verdict: approve`, then `Reviewed-head: <40-char SHA>`. The check reads the owner's newest review whose head line names the PR head, or a commit followed only by base merges ("Update branch"): approve passes, another verdict fails, none keeps the status pending, blocking merge. A new content commit needs a new review. The owner reviews fork PRs by hand (read-only token).

### Attribution

- Agent commits end with a blank line and `Co-Authored-By: <agent name and model> <noreply@anthropic.com>`; agent PR bodies end with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`. Agents never add `Signed-off-by`.
- Merge commits are the default; a squash merge of agent commits must keep the trailer.

### Releases

- Tags are SemVer `v<major>.<minor>.<patch>[-<prerelease>]`, no leading zeros, no `+build`; the tag and the GitHub release share the string. `package.json` versions stay `0.0.0`. The first rebuild release is `v1.0.0`. An HTTP contract or documented behavior change is MAJOR.
- A stable tag points at a `main` commit that passed `Quality gates`. Never move or reuse a published tag; retract a faulty release with `gh release delete <tag> --cleanup-tag` and release the next number.
- The owner chooses the version and does every release write; agents never tag or release. Procedure ([ADR-0027](../adr/0027-github-native-releases.md)): signed tag, `production-deploy` green, then draft from the tag with `--verify-tag --generate-notes`, edit, publish ([runbook](../runbooks/cutover-runbook-release.md) steps 4.3 to 4.5).

## Enforced by

- `scripts/ci/reviewer-record.ts`: exempts docs-only, editor-only and Renovate-managed-files-only Renovate PRs, keeps the `Reviewer record` status pending until an approving record bound to the head exists, and fails another verdict.
- `scripts/ci/commit-message.ts`: rejects non-Conventional subjects and an AI-agent `Signed-off-by`. Extend its identity list only with a test.
- `checkDeployRequest` (`scripts/release/production.ts`): only a stable `vX.Y.Z` tag or `main` deploys production.

## Read more

- [ADR-0027](../adr/0027-github-native-releases.md) releases; [ADR-0038](../adr/0038-right-sized-pr-workflow.md) review tiers.
