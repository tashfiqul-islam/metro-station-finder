# Default-branch cutover runbook (master to main, v1.0.0)

Status: plan. Nothing here has been run. The runbook is split by task. Each part is 12 KB or less. Step numbers are unchanged, so "step 6.4" means the same step as before.

| Part                                                             | Steps                                                                                                  | Use it to                                    |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------- |
| [Prepare, freeze, switch](cutover-runbook-switch.md)             | 0 Prepare, 1 Freeze, 2 Bring the rebuild into main, 3 Switch the default                               | prepare, then make `main` the default branch |
| [Production, release, delete master](cutover-runbook-release.md) | 4 Production and release, 5 Soak, 6 Delete master and retire the integration branch, Rollback by stage | ship `v1.0.0`, clean up, or undo a stage     |

The decision and preconditions are in [ADR-0008](../adr/0008-default-branch-switch.md). Naming and release-note rules are in the [version and tag policy](workflow.md#releases).
