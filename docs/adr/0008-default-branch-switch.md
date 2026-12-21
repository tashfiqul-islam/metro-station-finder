# ADR-0008: Default-branch switch from master to main for v1.0.0

- Status: Accepted; the switch ran early, before v1.0.0, on the owner's decision of 2026-12-15
- Date: 2026-11-04

## Context

The default branch was `master`, the legacy app, while the rebuild lived on `feature/metro-rebuild`. Schedules, manual dispatch, Renovate, Dependabot and CODEOWNERS follow the default branch, so they were inert or read the wrong code. `main` already existed with its own ruleset, so a rename was impossible.

## Decision

- **No rename.** The rebuild reached `main` by a merge-commit pull request from `feature/metro-rebuild`, the default switched to `main`, and open pull requests were retargeted with `gh pr edit --base main`. `main` is the only integration branch; ticket pull requests target it.
- **Early switch.** The switch did not wait for v1.0.0 or a production deployment. `master` and `feature/metro-rebuild` were deleted in the same window, after a verified offline `git bundle` of `master` (two copies) and a SHA guard; the soak before deletion was waived.
- **Legacy archive.** The legacy app stays on GitHub as the branch `legacy-master` at `af903d7a2c1bf08165cfcf4a00ca0c0d73eedead`, protected by ruleset 29609628 (no deletion, no force-push). Tags `v0.0.1` and `v0.0.2` remain.
- **v1.0.0 stays gated.** It ships only when the owner says go and: `bun run check`, build, smoke, `bundle:check` and the scans pass on the release commit; a production deployment of that exact commit works with smoke evidence ([ADR-0012](0012-production-deploy.md)); [feature parity](../product/feature-parity.md) has no gap the owner has not accepted; and every planning issue whose Release field is `v1.0.0` is Done or listed under `Deferred`. The owner then pushes the signed tag and publishes the release as [ADR-0027](0027-github-native-releases.md) describes. The legacy Pages site is unpublished after production is live.
- **Versions** follow SemVer; the owner picks the number ([workflow](../agents/workflow.md)).
- **Rollback** is fix-forward on `main` by pull request. To restore the legacy default, recreate `master` from `legacy-master`, recreate its ruleset 29558729 from the saved JSON, then set the default back. Steps are in the [cutover runbook](../runbooks/cutover-runbook.md) and the [release runbook](../runbooks/cutover-runbook-release.md).

## Consequences

- Scheduled workflows such as the weekly Cloudflare token check, Renovate and Dependabot now run against `main`.
- The state of the published legacy Pages site after `master` was deleted is unverified.
- Deleting `legacy-master` would lose the only online copy of the post-`v0.0.2` legacy history; the ruleset blocks it.

Enforced by: `scripts/release/cutover-plan.test.ts` and `scripts/release/cutover-preflight.test.ts` (`bun run cutover:preflight`); the switch itself was an owner action.
