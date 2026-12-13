# Workflow

Read when: preparing or implementing a ticket, opening or reviewing a PR, committing as an agent, or naming a release.

## Rules

### Preparation

- Keep research, settled specification, ticket preparation and implementation separate: settle domain terms, spec and test seams, then create bounded tickets with [skills](skills.md), the [tracker](tracker.md) and the [specification](../templates/specification.md) and [ticket](../templates/ticket.md) templates.
- Ready needs a linked settled spec or decision, a bounded independently verifiable slice, failure and boundary acceptance checks that can fail on base, blocker relations, required tools and data, a check plan and no material unknowns. Open blockers keep it in Backlog. Ready is state, not label.

### Execution

- Backlog captures scope; Ready records readiness; explicit authorization starts work; In Progress is implementation; In Review carries the PR and evidence; Done needs a verified merge to `main` unless the integration rule below applies; Cancelled gives a reason and replacement.
- One fresh-session outcome per ticket and PR, in an isolated worktree; keep explicit exclusions, no unrelated cleanup. Record base, head, commands, results, unrun checks, dispositions and gaps.
- Owner rule: ticket PRs target `feature/metro-rebuild`; merge only under explicit ticket authorization. For authorized rebuild tickets Done follows a verified merge there with required CI and resolved review (overrides the main-only rule); flag premature automatic Done. The default base stays until v1.0.0 is ready and changes only at [runbook](cutover-runbook.md) step 6.4, with CONTRIBUTING.md and tracker.md. Done is not released: that needs a tag, its SHA and deployment smoke evidence.
- Never merge the base into an open PR speculatively; update only when GitHub reports it behind and you are about to merge, preferably with server-side "Update branch". Its merge commits satisfy the signed-commits rule: GitHub signs web commits ([Web-verified](https://docs.github.com/en/authentication/managing-commit-signature-verification/about-commit-signature-verification)); #129 to #131 (2026-11-10) show them `verified` (Repo-verified).
- The PR body is the record; write a `docs/evidence/` file only for investigations, measurements or decisions later docs cite.

### Independent review

- Every PR not entirely markdown under `docs/` or at the root gets an independent review. Docs-only PRs write `none (docs only)` in `Reviewer` and still need green `Quality gates`. The owner's merge is the owner review. Code typos are not exempt.
- The reviewer works in a fresh, different session with read-only tools and sees only the ticket or spec, base and head commits and the committed diff (no implementer reasoning). It follows the [checklist](review-checklist.md) to rank findings (Critical, Important, Minor) with file and line and state what it verified and could not.
- Reports are leads, not authority. Verify each finding, then record one disposition: fixed (commit), disproved (evidence), accepted (reason, who) or deferred (ticket); Critical findings must be fixed or disproved, Important ones may also be accepted or deferred, with the reason. Merge only after dispositions are recorded and hosted checks are green. After each merge, read the integration branch's push run of `Quality gates`: only pushes run Firefox, WebKit and mobile-chrome.
- `Reviewer` names the agent or person and links an issue comment or PR review on this PR holding the report, dispositions and a line `Reviewed-head: <40-char SHA>`: the PR head, or a commit followed only by base merges (content not inspected). Subagents are read-only, so the coordinator runs `bun run review:post <pr> <reviewed-head> <report file> <agent>` (dispositions in the file): it posts the comment and rewrites the Reviewer section; never hand-edit it. The check proves a disposition record bound to the reviewed head exists, not that a review ran.

### Attribution

- Agent commits end with a blank line and one trailer: `Co-Authored-By: <agent name and model> <noreply@anthropic.com>`. Agent PR bodies end with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- Agents never add `Signed-off-by`. Human-only commits carry no trailer; a person may sign off their own.
- Merge commits are the default. If a PR with agent commits is squash-merged, the merger checks the final message ends with the trailer.

### Releases

- Tags follow SemVer `v<major>.<minor>.<patch>[-<prerelease>]` (no leading zeros or `+build`); the git tag and the GitHub release share one string. `package.json` versions stay `0.0.0`. `v0.0.1`, `v0.0.2` are legacy; the first rebuild release is `v1.0.0`. An HTTP contract or documented behavior change is MAJOR.
- A stable tag points at a default-branch commit that passed `Quality gates`. Never move, reuse or delete a published tag except to retract a faulty release (the next takes the next number). Dry runs use `v0.0.0-<name>-test` only while immutable releases are off.
- The owner chooses the version and does every release write; agents and automation never choose one, create a tag, or create, edit or publish a release. Scope: planning issues whose Release field is the tag, each Done or under `Deferred`.- Procedure ([ADR-0027](../adr/0027-github-native-releases.md)): push a signed tag (`git tag -s`), which runs `production-deploy`; only after it succeeds, draft from the existing tag with `gh release create --verify-tag --generate-notes`, edit, publish. Exact commands: [runbook](cutover-runbook.md) steps 4.3 to 4.5.

## Enforced by

- `scripts/ci/reviewer-record.ts` (`Reviewer record` workflow): fails a PR without that record.
- `scripts/ci/commit-message.ts`: rejects non-Conventional subjects and an AI-agent `Signed-off-by`. Extend its identity list only with a test.
- `scripts/gates/base-branch.ts` (`branches:check`): fails when CONTRIBUTING.md, this file and tracker.md name different bases.
- `validateTag` (`scripts/release/cutover-preflight.ts`): fails a tag that breaks the grammar.

## Read more

- [Details](../evidence/metro-86-moved-workflow.md).
