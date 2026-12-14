# Current phase: foundation rebuild

Read when: you need the rebuild, cutover or legacy-baseline facts that hold only until the default-branch switch. Delete this file at cutover (see Read more).

## Rules

- The repository is the independent rebuild on `feature/metro-rebuild`; PR target and Done are in the [workflow](workflow.md#execution). Keep the rebuild lineage independent of the legacy history; METRO-11 prepares `main` from reviewed rebuild history.
- The default branch stays `master` until v1.0.0 is fully ready to release. Switching it, its order and its rollback are in [ADR-0008](../adr/0008-default-branch-switch.md) and the [cutover runbook](../runbooks/cutover-runbook.md). Removing `master` is separately authorized. Do not switch, delete or retarget a branch without that authorization.
- The step 6.4 pull request that changes the base branch also deletes this file and every link to it.
- The weekly Cloudflare token check and other scheduled workflows run only from the default branch, so they start running at the switch. Until then dispatch the token check by hand.
- Legacy baseline `af903d7` (Next pages, components, services and utils; no test runner, no layered workspace) is evidence of old behavior, not of the rebuild. Use it only for parity and glossary evidence: [parity](../product/feature-parity.md), [glossary](../product/glossary.md). Do not invent rebuild behavior from it; inspect the [baseline tree](https://github.com/tashfiqul-islam/metro-station-finder/tree/af903d7a2c1bf08165cfcf4a00ca0c0d73eedead) before relying on it.

## Enforced by

- `scripts/gates/base-branch.ts` (`branches:check`): fails when the base-branch documents disagree.
- `scripts/release/cutover-preflight.ts` (`bun run cutover:preflight`): read-only report of the switch preconditions.

## Read more

- [ADR-0008](../adr/0008-default-branch-switch.md), [cutover runbook](../runbooks/cutover-runbook.md), [development notes](../development.md#release-time-branch-transition).
