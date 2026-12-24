# ADR-0012: Production deploy with staged rollout, smoke and automatic rollback

- Status: Accepted
- Date: 2026-11-05

## Context

The deploy job holds the production token, so it must never run unreviewed code. Splitting traffic by percentage breaks hashed files, because a page from one version can ask for files of the other.

## Decision

1. **Trigger and lineage.** `.github/workflows/production-deploy.yml` runs on a pushed tag `vX.Y.Z` and on a dispatch of `main`. Before any tool or secret, it stops a commit that is not on `main`; `scripts/release/production.ts` then allows only a stable tag or `main`.
2. **Approval.** The `production` environment has one required reviewer, the owner, and accepts only tags `v*` and the branch `main`.
3. **Rollout.** Upload the version at 0 percent, smoke it through a version override and prove its commit with `x-preview-sha`. Then move it to 100 percent, smoke, wait 120 s and smoke again. There is no step in between.
4. **Automatic rollback.** Any failure, cancellation or timeout after staging rolls back to the previous version and smokes that. The run stays red. If the current state is split or unreadable, the run stops before changing anything.
5. **Smoke.** It fails when the served scripts hold no Maps key.
6. **Deployment record.** GitHub records a successful `production` deployment only when every step passed. A release counts as shipped only with that record.
7. **Off switch.** The job runs only when the repository variable `PRODUCTION_DEPLOY_ENABLED` is `true`. Cloudflare credentials exist only in the `production` environment, never at repository level.
8. **Credentials.** The production token belongs to one account and reaches only the Wrangler steps, one inline test and `scripts/release/cloudflare-token-check.sh`, a shell script, so no JavaScript package other than Wrangler and its dependencies can read it. That check fails when the token is inactive or expires within 14 days. The Maps key reaches only the build step. The job restores no cache.

## Consequences

- A defect seen only under real traffic reaches everyone at once. It is rolled back by hand ([deploy runbook](../runbooks/deploy-runbook.md#roll-back-by-hand)) or fixed forward.
- A change to the token-check script is a change to credentialed code.

Enforced by: `scripts/release/production-workflow.test.ts`, `scripts/release/production.test.ts` and `scripts/release/cloudflare-token-check.test.ts`.
