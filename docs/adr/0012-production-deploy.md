# ADR-0012: Production deploy with staged rollout, smoke and automatic rollback

- Status: Accepted
- Date: 2026-11-05

## Context

A release counts as shipped only when GitHub records a successful `production` deployment of the tagged commit ([ADR-0027](0027-github-native-releases.md)). The job holds the production token, so it must never run unreviewed code. A percentage traffic split breaks hashed assets without a version-affinity rule, which the zone lacks. Setup: [deploy runbook](../runbooks/deploy-runbook.md).

## Decision

1. **Trigger and lineage.** `.github/workflows/production-deploy.yml` runs on a pushed tag `vX.Y.Z` and on `workflow_dispatch` of `main`. Before any tool or secret, an inline `git merge-base --is-ancestor "$GITHUB_SHA" origin/main` stops a commit that is not on `main`; the guard in `scripts/release/production.ts` then allows only a stable tag or `main`.
2. **Approval.** Environment `production` with one required reviewer, the owner, and deployment policies for tags `v*` and branch `main`.
3. **Rollout.** Upload a version, deploy `previous@100% new@0%`, smoke the new version through a version-override header, and prove the commit with `x-preview-sha` (set by `--var PREVIEW_SHA:<sha>`). Then deploy `new@100%`, smoke, soak 120 s, and smoke again. No intermediate percentage.
4. **Automatic rollback.** Any failure, cancellation or timeout after staging runs `wrangler rollback <previous-version-id>` and a smoke. The run stays red. An already split deployment or an unreadable `deployments status` answer stops the run before any change.
5. **Smoke.** Reuses `smokePreview` from `scripts/release/preview.ts`; also fails when the served scripts hold no Maps key.
6. **Deployment record.** The job-level `environment: production` creates the GitHub deployment of the commit, `success` only if every step passed.
7. **Off switch.** The job runs only when the repository variable `PRODUCTION_DEPLOY_ENABLED` is `true`, set last, after the owner checks the `production` environment ([deploy runbook](../runbooks/deploy-runbook.md#deploy)). Cloudflare credentials exist only as `production` environment secrets, never at repository or organization level.
8. **Credentials.** A dedicated, account-scoped production Cloudflare token. It reaches only the Wrangler steps, one inline `test -n` step, and `scripts/release/cloudflare-token-check.sh` (bash and curl, no Node), which fails when the token is inactive or expires within 14 days. The Maps key `VITE_GOOGLE_MAPS_API_KEY` reaches only the build step, run with `METRO_REQUIRE_MAPS_KEY=1`. No other script step holds a secret, and the job restores no cache.

## Consequences

- Rollout is binary: a defect seen only under real traffic reaches everyone at once.
- A bad release found later is rolled back by hand with `wrangler rollback` or fixed forward.
- A change to the token-check script is a change to credentialed code.

Enforced by: `scripts/release/production-workflow.test.ts` (including the token-check step pins), `scripts/release/production.test.ts` and `scripts/release/cloudflare-token-check.test.ts` (the shell check against a stub curl).

## Amendments

- 2026-12-23, planning#340: the token check is a shell script (`cloudflare-token-check.sh`) instead of a Node script, so no JavaScript runtime holds the token.
