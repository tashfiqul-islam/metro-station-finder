# Default-branch cutover runbook (master to main, v1.0.0)

Status: the switch was done on 2026-12-15 on the early-switch path below ([ADR-0008 amendment of 2026-12-15](../adr/0008-default-branch-switch.md#decision), planning#282); steps 3.5, 3.6, 4 and 5 have not been run and wait for the v1.0.0 release. Every command below is text for the repository owner to run after saying go; an agent runs only the read-only preflight. Stop at the first unexpected output. Never force-push, never move a tag, never skip a step to save time. The runbook is split by task. Each part is 12 KB or less. Steps 0 to 5 keep their numbers. Step 6 (delete `master`, retire the integration branch, update the docs) was done in the switch and retired from the runbook on 2026-12-16 with rollback stages A to C (planning#285); mentions of step 6 below and in part 1 record what was done, and the removed text is in git history.

| Part                                                    | Steps                                                                    | Use it to                                    |
| ------------------------------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------- |
| [Prepare, freeze, switch](cutover-runbook-switch.md)    | 0 Prepare, 1 Freeze, 2 Bring the rebuild into main, 3 Switch the default | prepare, then make `main` the default branch |
| [Production, release, soak](cutover-runbook-release.md) | 4 Production and release, 5 Soak, Rollback                               | ship `v1.0.0` or roll it back                |

## Early switch (owner decision of 2026-12-15)

The owner decided to switch early, after the planning#282 prep pull request merges and without a production deployment ([ADR-0008 amendment of 2026-12-15](../adr/0008-default-branch-switch.md#decision), planning#282). Path: steps 0 to 2, step 3 without 3.5 and 3.6, then steps 6.1 (bundle and SHA guard only; the scheduled-run check is waived), 6.2 and 6.3, all in one window. The planning#282 prep pull request already made the step 6.4 edits, except removing the retired integration branch from the workflow triggers and the manual-run allow-list, which its follow-up pull request to `main` did after the switch. Steps 3.5, 3.6, 4 and 5 run at the v1.0.0 release. The legacy app stays on `legacy-master`; rollback is the amendment's, not Stage A or B.

The decision and preconditions are in [ADR-0008](../adr/0008-default-branch-switch.md). Naming and release-note rules are in the [version and tag policy](../agents/workflow.md#releases).
