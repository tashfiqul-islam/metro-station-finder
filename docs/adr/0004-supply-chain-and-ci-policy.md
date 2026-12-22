# ADR-0004: Supply-chain and CI policy

- Status: Accepted
- Date: 2026-11-03
- Amended by: ADR-0038 (the ruleset no longer requires up-to-date branches)

## Context

Dependencies, tools and Actions were pinned by hand, with no update automation, release cooldown, workflow lint, commit-message rule or Git-history secret scan. A public repository with a deploy token needs all of them. See [quality gates](../agents/quality-gates.md) and [maintenance](../agents/maintenance.md).

## Decision

- Pin every runtime, tool, dependency and Action exactly, at the newest stable release at least three days old. Bun enforces `install.minimumReleaseAge = 259200`; Renovate (`.github/renovate.json5`) uses `minimumReleaseAge: "3 days"`, and the two must match. Security fixes may bypass the cooldown; any other early pin needs a recorded reason.
- Trust no dependency install scripts: `"trustedDependencies": []` in the root `package.json`.
- Renovate is a mise tool (`npm:renovate`), not a Bun dependency, and its config is validated in `check`. One owner-approved trust exception stands: `trust_policy_excludes = ["@yarnpkg/libzip@3.2.2"]`, to be removed when upstream publishes provenance again.
- Lint workflows with pinned actionlint and zizmor in `check`. Workflows use `permissions: {}` at the top, explicit per-job permissions, full-SHA Actions with version comments, `persist-credentials: false`, a pinned runner image, and untrusted values only through `env`.
- Require Conventional Commits through a `commit-msg` hook and the same check over the pull-request range in CI.
- Scan the full Git history with pinned Gitleaks (`bun run scan:history`, redacted) in the `checks` job. Two legacy findings from a deleted key are allowlisted by exact fingerprint in `.gitleaksignore`.
- `scan:dependencies` is plain `bun audit`, with no `--ignore`. `shortcut:` a root `overrides` entry forces `ws` to `8.23.4`, because the 1.x Cloudflare Vite plugin pins a vulnerable `ws`; remove it when the toolchain no longer pins `ws` below 8.23.0.
- The `main` ruleset (26467450) requires `Quality gates`, `Reviewer record`, `Dependency review`, `Analyze (javascript-typescript)`, `Analyze (actions)` and `CodeQL` without requiring up-to-date branches, plus pull requests, signed commits, resolved conversations, and no force-push, deletion or bypass. The weekly dependency audit (`audit` job of `scheduled-checks.yml`) is advisory.

## Consequences

- Updates arrive as reviewed pull requests, never newer than three days unless security requires it.
- The trust exception, the history allowlist and the `ws` override are standing exceptions that must be revisited, not silently extended. None has an automated expiry.
- Commits with non-conventional subjects cannot land.

Enforced by: `scripts/gates/configuration.ts` (pins, matching cooldowns, empty `trustedDependencies`), `scripts/ci/commit-message.ts` with the hook in `hk.pkl`, `bun run lint:workflows`, `bun run renovate:check`, `bun run scan:history`, and `scripts/ci/required-checks.test.ts`.

## Amendments

- 2026-12-22, planning#326: the required checks are no longer strict; a branch need not be up to date with `main` ([ADR-0038](0038-right-sized-pr-workflow.md)).
