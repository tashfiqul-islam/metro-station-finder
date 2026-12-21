# Maintenance

Read when: changing tools, dependencies, pins, hooks, CI credentials, deploys, releases or Renovate.

## Rules

- Use Bun and the exact pins in `mise.toml`, package manifests and `bun.lock`. `bun run setup` runs the three setup commands in [AGENTS.md](../../AGENTS.md#commands) in order, stops at the first failure and sets an empty `MISE_GLOBAL_CONFIG_FILE` and `MISE_CEILING_PATHS` to the checkout's parent folder itself, so no personal or parent-folder mise config loads; rerunning it changes nothing. `mise.toml` sets `tool_config.locked = true` and never the global `locked` setting. A global tool install is not project evidence.
- Install hooks per checkout, repeated for linked worktrees. Preserve staged-snapshot stashing and failure restoration. Test real hooks in disposable fixtures, never in the caller's index or worktree ([testing](testing.md)).
- `mise.lock` (with `.mise/locks/`) records per-platform URL and sha256 for `windows-x64` and `linux-x64` only. Update a pin by editing `mise.toml`, running `mise lock` (never edit the lock by hand), reviewing `git diff mise.lock .mise` and committing both. A new tool also needs a reviewed backend entry in `scripts/gates/mise-lock.ts`. Every workflow using `jdx/mise-action` sets workflow-level `MISE_LOCKED: "1"`.
- Renovate PRs must use a `minimumReleaseAge` equal to Bun's `install.minimumReleaseAge` in `bunfig.toml` (259200 s). Advisories bypass the cooldown. A pin newer than the cooldown needs a reason in evidence. Until Renovate opens pull requests against `main` (cutover runbook step 3.3), pins are bumped by hand monthly ([runbook](../runbooks/maintenance-runbook-tooling.md#monthly-dependency-bump-planning171)). If a bump fails `check` on the lock, run `mise lock` on the PR branch. `bun-types` equals the version `@types/bun` depends on.
- CI actions are pinned to full commits on `ubuntu-24.04` with the mise version in `mise.toml` `min_version`, `permissions: {}` at workflow level, job-level read-only `contents` and no persisted checkout credentials. Verify official release commits before updating; keep least privilege.
- Updates need a frozen install, canonical checks, real hook regression tests and [independent review](workflow.md#independent-review). Keep the TypeScript 7 compiler settings and the TypeScript 6 dependency-parser seam.
- No deployment or rollback automation exists beyond the jobs below. A gate pass authorizes no preview, production deploy or release. Roll back a bad change with a reviewed signed revert. The switch (done 2026-12-15) and the remaining v1.0.0 steps are in [ADR-0008](../adr/0008-default-branch-switch.md) and the [cutover runbook](../runbooks/cutover-runbook.md); `bun run cutover:preflight` reports its preconditions read-only.
- A credentialed job (as `scripts/ci/workflow-policy.ts` defines it) has no `actions/cache` or `actions/download-artifact` step and sets `cache: false` on every `jdx/mise-action` step. The `preview` job and `preview-cleanup.yml` also AND together, in their `if`, the same-repository check and every bot check (actor, PR author, `user.type`, `sender.type`), with no `||`. No bot gets the token. No setup-action `cache` input (not detected).
- Preview: same-repository PRs by a person get Worker `metro-scaffold-pr-<number>` from the `preview` job. `CLOUDFLARE_API_TOKEN` (secret) and `CLOUDFLARE_ACCOUNT_ID` (variable) live only in GitHub environment `preview`; the environment has no reviewers (they would stall the alarm and every deploy). Roll back with `wrangler rollback --name metro-scaffold-pr-<number>`; never run it against `metro-scaffold` (production). Use two account-scoped tokens, one for `preview` and one for `production`, each narrowed to its job and each with an expiry. Rotation and alarm: [runbook](../runbooks/maintenance-runbook-tokens.md).
- Concurrency: `Quality` cancels superseded runs only for PRs. `Reviewer record` never cancels: runs queue, and each sets its commit status pending, then to the result. Deploy, token-check and any credentialed job use `cancel-in-progress: false`.
- No workflow drafts, publishes or syncs releases, and none holds a release credential ([ADR-0027](../adr/0027-github-native-releases.md)). Release and tag rules, including retracting a faulty release, are in [workflow](workflow.md#releases).
- Production deploy (`.github/workflows/production-deploy.yml`) ships a stable `v*` tag to Worker `metro-scaffold` through the approval-gated `production` environment, with automatic `wrangler rollback` on failure. It stays off until the owner sets `PRODUCTION_DEPLOY_ENABLED=true`. See the [deploy runbook](../runbooks/deploy-runbook.md).
- `CLOUDFLARE_API_TOKEN` must not live in the repository folder; scripts read them from the process environment. Deny rules and owner steps: [runbook](../runbooks/maintenance-runbook-tokens.md#local-tokens-outside-the-repository-metro-85).
- Google quota caps follow [ADR-0039](../adr/0039-zero-cost-guardrails.md): raising one, or a 0 row, needs its rule and the owner's sign-off; `google-quota-drift.yml` fails daily on drift.
- GitHub security settings are owner-only; `bun run github:settings -- check tashfiqul-islam/metro-station-finder` reads them (GET only) and fails on drift ([runbook](../runbooks/github-settings.md)).

## Enforced by

- `scripts/gates/{configuration,mise-lock}.ts` (in `check` and bootstrap): fail when the lock and `mise.toml` disagree, `minimumReleaseAge` values differ or `trustedDependencies` drifts. Fix the pin, not the check.
- `lint:workflows` (actionlint, zizmor): fails an unpinned action, persisted checkout credentials or template injection. `scripts/ci/ci-hardening.test.ts`: fails a credentialed-cache, bot-check or `cancel-in-progress` violation, a secret read outside a listed step, an unlisted environment or permission scope. `scripts/policy/lint-config.test.ts`: fails when `bun-types` and `@types/bun` differ.
- `scripts/release/cloudflare-token-check.ts`: fails on an inactive or soon-expiring token.

## Read more

- [ADR-0006](../adr/0006-cloudflare-preview.md), [ADR-0012](../adr/0012-production-deploy.md).
