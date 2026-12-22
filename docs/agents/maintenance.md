# Maintenance

Read when: changing tools, dependencies, pins, hooks, CI credentials, deploys, releases or Renovate.

## Rules

- Use Bun and the exact pins in `mise.toml`, the manifests and `bun.lock`. `bun run setup` runs the setup commands in [AGENTS.md](../../AGENTS.md) and isolates mise from personal configs ([development](../development.md)). `mise.toml` sets `tool_config.locked = true`, never the global `locked`. A global tool install is not project evidence.
- Install hooks per checkout, including linked worktrees. Test real hooks in disposable fixtures, never in the caller's index or worktree.
- Update a tool pin by editing `mise.toml`, running `mise lock` (never edit `mise.lock` by hand), reviewing `git diff mise.lock .mise` and committing both. The lock covers `windows-x64` and `linux-x64`. A new tool also needs a reviewed backend entry in `scripts/gates/mise-lock.ts`. Every workflow using `jdx/mise-action` sets `MISE_LOCKED: "1"`.
- Renovate's `minimumReleaseAge` equals Bun's `install.minimumReleaseAge` in `bunfig.toml`; advisories bypass the cooldown, and a pin newer than it needs a reason in the PR. If a bump fails on the mise lock, run `mise lock` on the PR branch. `bun-types` equals the version `@types/bun` depends on. Renovate automerges patch and minor updates of devDependencies, Actions (versions and digests) and tools, and lockfile maintenance, through GitHub auto-merge, so the ruleset's required checks gate each merge; majors and runtime dependencies stay manual (planning#326).
- CI actions are pinned to full commits with least-privilege permissions. Verify official release commits before updating. Updates need a frozen install, the canonical checks and real hook tests. Keep the TypeScript 7 compiler settings and the TypeScript 6 dependency-parser seam.
- Credentialed jobs use no caches or downloaded artifacts, run only for same-repository PRs by a person (every bot check ANDed, never `||`), and never cancel in progress; `scripts/ci/workflow-policy.ts` defines them and `ci-hardening.test.ts` holds the details. No bot gets a token.
- Preview: same-repository PRs by a person get Worker `metro-scaffold-pr-<number>`. `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` live only in GitHub environment `preview`, which has no reviewers; no token ever lives in the repository folder. Roll back a preview with `wrangler rollback --name metro-scaffold-pr-<number>`, never against `metro-scaffold` (production). Use one account-scoped token with an expiry per environment ([tokens runbook](../runbooks/maintenance-runbook-tokens.md)).
- Production deploy (`production-deploy.yml`) ships a stable `v*` tag to `metro-scaffold` through the approval-gated `production` environment, rolls back automatically on failure, and stays off until the owner sets `PRODUCTION_DEPLOY_ENABLED=true` ([deploy runbook](../runbooks/deploy-runbook.md)). A gate pass authorizes no deploy or release. Roll back a bad change with a reviewed signed revert.
- No workflow drafts, publishes or syncs releases or holds a release credential ([ADR-0027](../adr/0027-github-native-releases.md)); release rules are in [workflow](workflow.md).
- Google quota caps follow [ADR-0039](../adr/0039-zero-cost-guardrails.md): raising one needs its rule and the owner's sign-off.
- GitHub security settings are owner-only; `bun run github:settings -- check tashfiqul-islam/metro-station-finder` reads them and fails on drift ([runbook](../runbooks/github-settings.md)).

## Enforced by

- `scripts/gates/{configuration,mise-lock}.ts`: lock and `mise.toml` disagree, `minimumReleaseAge` values differ, `trustedDependencies` drifts. Fix the pin, not the check.
- `scripts/ci/ci-hardening.test.ts`: credentialed jobs, concurrency, secret reads, environments and permission scopes. `scripts/policy/lint-config.test.ts`: `bun-types` drift.
- `scripts/release/cloudflare-token-check.ts`, `google-quota-drift.yml`: expiring tokens and quota drift.

## Read more

- [ADR-0006](../adr/0006-cloudflare-preview.md), [ADR-0012](../adr/0012-production-deploy.md), [maintenance runbook](../runbooks/maintenance-runbook.md).
