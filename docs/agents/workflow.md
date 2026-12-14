# Workflow

Read when: preparing or implementing a ticket, opening or reviewing a PR, committing as an agent, or naming a release.

## Rules

### Preparation

- Keep research, settled specification, ticket preparation and implementation separate. Settle terms, spec and test seams first, then create bounded tickets with [skills](skills.md), the [tracker](tracker.md) and the [specification](../templates/specification.md) and [ticket](../templates/ticket.md) templates.
- Ready needs a linked settled spec or decision, a bounded independently verifiable slice, failure and boundary acceptance checks that can fail on base, blocker relations, required tools and data, a check plan and no material unknowns. Open blockers keep a ticket in Backlog.

### Execution

- Backlog captures scope. Ready records readiness. Explicit authorization starts work. In Progress is implementation. In Review carries the PR and evidence. Done needs fresh acceptance evidence, resolved review, green CI and an authorized, verified merge; the merge target is `main` unless the integration rule below applies. Cancelled gives a reason and a replacement.
- One fresh-session outcome per ticket and PR, in an isolated worktree. Keep explicit exclusions; no unrelated cleanup. Record base, head, commands, results, unrun checks, dispositions and gaps.
- Owner rule: ticket PRs target `feature/metro-rebuild`. Merge only under explicit ticket authorization. For authorized rebuild tickets, Done follows a verified merge there. Flag a premature automatic Done. The default base stays until v1.0.0 is ready. It changes only at [runbook](cutover-runbook.md) step 6.4, with CONTRIBUTING.md and tracker.md. Done is not released: a release needs a tag, its SHA and deployment smoke evidence.
- Never merge the base into an open PR speculatively. Update only when GitHub reports it behind and you are about to merge, preferably with server-side "Update branch".
- The PR body is the record. Write a `docs/evidence/` file only for investigations, measurements or decisions that later docs cite.

### Independent review

- Every PR not entirely markdown under `docs/` or at the root gets an independent review. Docs-only PRs write `none (docs only)` in `Reviewer` and still need green `Quality gates`. The owner's merge is the owner review. Code typos are not exempt.
- The reviewer works in a fresh, different session with read-only tools. It follows the [checklist](review-checklist.md), which sets its inputs.
- Reports are leads, not authority. Verify each finding, then record one disposition: fixed (commit), disproved (evidence), accepted (reason, who) or deferred (ticket). Fix or disprove Critical findings. Important ones may also be accepted or deferred, with the reason. Merge only with dispositions recorded and hosted checks green. After each merge, read the integration branch's push run of `Quality gates`: a pull request that touches no web path runs Chromium only, so pushes still matter.
- `Reviewer` names the agent or person and links a comment or review on this PR that holds the report, the dispositions and `Reviewed-head: <40-char SHA>`. The coordinator posts it with `bun run review:post`; never hand-edit the section. The record rules are in the [checklist](review-checklist.md). Until the record exists, open the PR with a `## Reviewer pending` section: `Reviewer record` then shows in progress, not failed, and the merge stays blocked. A placeholder, stale head, malformed record or second Reviewer section fails. A fork PR cannot create the check (read-only token): it stays blocked and the owner reviews it by hand.

### Attribution

- Agent commits end with a blank line and one trailer: `Co-Authored-By: <agent name and model> <noreply@anthropic.com>`. Agent PR bodies end with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- Agents never add `Signed-off-by`. Human-only commits carry no trailer; a person may sign off their own.
- Merge commits are the default. If a PR with agent commits is squash-merged, the merger checks that the final message ends with the trailer.

### Releases

- Tags follow SemVer `v<major>.<minor>.<patch>[-<prerelease>]` (no leading zeros or `+build`). The git tag and the GitHub release share one string. `package.json` versions stay `0.0.0`. `v0.0.1` and `v0.0.2` are legacy; the first rebuild release is `v1.0.0`. An HTTP contract or documented behavior change is MAJOR.
- A stable tag points at a default-branch commit that passed `Quality gates`. Never move, reuse or delete a published tag, except to retract a faulty release: `gh release delete <tag> --cleanup-tag`, then release the next number. With immutable releases on, a tag name cannot be reused. Dry runs use `v0.0.0-<name>-test` only while immutable releases are off.
- The owner chooses the version and does every release write. Agents and automation never choose one, create a tag, or create, edit or publish a release. Scope: planning issues whose Release field is the tag, each Done or under `Deferred`.
- Procedure ([ADR-0027](../adr/0027-github-native-releases.md)): push a signed tag (`git tag -s`), which runs `production-deploy`. Only after it succeeds, draft from the existing tag with `gh release create --verify-tag --generate-notes`, edit, publish. Commands: [runbook](cutover-runbook-release.md) steps 4.3 to 4.5.

## Enforced by

- `scripts/ci/reviewer-record.ts`: leaves `Reviewer record` pending until a record exists and fails an invalid one. If the check is stuck in progress, read the `Evaluate the Reviewer record` job.
- `scripts/ci/commit-message.ts`: rejects non-Conventional subjects and an AI-agent `Signed-off-by`. Extend its identity list only with a test.
- `scripts/gates/base-branch.ts` (`branches:check`): fails when CONTRIBUTING.md, this file and tracker.md name different bases.
- `validateTag` (`scripts/release/cutover-preflight.ts`): fails a tag that breaks the grammar.

## Read more

- [Details](https://github.com/tashfiqul-islam/metro-station-finder/blob/docs-archive-2026-12/docs/evidence/metro-86-moved-workflow.md).
