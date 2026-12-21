# Workflow

Read when: preparing or implementing a ticket, opening or reviewing a PR, committing as an agent, or naming a release.

## Rules

### Tickets and PRs

- A ticket is Ready when it links its spec or decision, is one verifiable slice, and has acceptance checks that fail on base. Prepare tickets with [skills](skills.md), the [tracker](tracker.md) and the [ticket template](../templates/ticket.md).
- One ticket, one PR, one isolated worktree. No unrelated cleanup. The PR body is the record: base, head, commands run and not run, results, gaps.
- Owner rule: ticket PRs target `main`, the only integration branch; the legacy app is on `legacy-master` ([ADR-0008](../adr/0008-default-branch-switch.md)). Merge only under explicit ticket authorization. Done needs a verified merge; a release needs a tag and deployment smoke.
- Update an open PR from its base only when GitHub reports it behind and you are about to merge.

### Independent review

- Review tier comes from changed paths, never labels or body (ADR-0038). A (docs, tests, no record): markdown under `docs/` or at the root, `e2e/`, `apps/web/test-support/`, `apps/` or `packages/` `*.test.ts(x)`, minus gate files. B: A paths plus `bun.lock` with `package.json` changing only versions, to plain semver. CLAUDE.md, AGENTS.md or any other path makes the PR C. B and C get an independent review; all need green `Quality gates`. The owner's merge is the owner review.
- The reviewer works in a fresh, different session with read-only tools and follows the [checklist](review-checklist.md), which sets its inputs.
- Reports are leads. Verify each finding, then record one disposition: fixed (commit), disproved (evidence), accepted (reason, who) or deferred (ticket). Fix or disprove Critical findings. Important ones may be accepted or deferred with a reason. Merge only with dispositions recorded and hosted checks green. After each merge, read the `main` push run of `Quality gates`: a PR with no web path runs Chromium only.
- `Reviewer` names the agent or person and links a comment or review on this PR holding `Reviewed-head: <40-char SHA>` and, for C, a `Dispositions` section with real content (clean: `None: no findings.`); for B, a `Verdict: approve` line. The coordinator posts it with `bun run review:post`; never hand-edit the section. On Renovate PRs the owner comment counts; on a conflict tick the rebase checkbox and review the new head, never the web editor (its merge keeps the old record on new content). Edit a PR body only with `bun run pr:body <pr> <file>`, which keeps the record. Until then the section says `pending` (or a `## Reviewer pending` heading): the status stays pending, blocking merge. Another placeholder, a stale head, malformed record or second Reviewer section fails. The owner reviews fork PRs by hand (read-only token).

### Attribution

- Agent commits end with a blank line and `Co-Authored-By: <agent name and model> <noreply@anthropic.com>`; agent PR bodies end with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`. Agents never add `Signed-off-by`.
- Merge commits are the default; a squash merge of agent commits must keep the trailer.

### Releases

- Tags are SemVer `v<major>.<minor>.<patch>[-<prerelease>]`, no leading zeros, no `+build`; the tag and the GitHub release share the string. `package.json` versions stay `0.0.0`. The first rebuild release is `v1.0.0`. An HTTP contract or documented behavior change is MAJOR.
- A stable tag points at a `main` commit that passed `Quality gates`. Never move or reuse a published tag; retract a faulty release with `gh release delete <tag> --cleanup-tag` and release the next number.
- The owner chooses the version and does every release write; agents never tag or release. Procedure ([ADR-0027](../adr/0027-github-native-releases.md)): signed tag, `production-deploy` green, then draft from the tag with `--verify-tag --generate-notes`, edit, publish ([runbook](../runbooks/cutover-runbook-release.md) steps 4.3 to 4.5).

## Enforced by

- `scripts/ci/reviewer-record.ts`: picks the tier, keeps the `Reviewer record` status pending until a record exists and fails an invalid one.
- `scripts/ci/commit-message.ts`: rejects non-Conventional subjects and an AI-agent `Signed-off-by`. Extend its identity list only with a test.
- `scripts/gates/base-branch.ts` (`branches:check`): fails when CONTRIBUTING.md, this file and tracker.md name different bases.
- `validateTag` (`scripts/release/cutover-preflight.ts`): fails a tag that breaks the grammar.

## Read more

- [ADR-0027](../adr/0027-github-native-releases.md) releases; [ADR-0038](../adr/0038-right-sized-pr-workflow.md) review tiers.
