# Release runbook (v1.0.0)

The default branch is `main` since the switch of 2026-12-15 ([ADR-0008](../adr/0008-default-branch-switch.md)). What is left is the first production release: steps 4 and 5 and the rollback, in [part 2](cutover-runbook-release.md). Every command is text for the repository owner to run after saying go; an agent runs only the read-only preflight. Stop at the first unexpected output. Never force-push, never move a tag, never skip a step to save time.

Set the repository and the tag first (PowerShell):

```powershell
$R = "tashfiqul-islam/metro-station-finder"
$TAG = "v1.0.0"
```

| Part                                                    | Steps                                      | Use it to                     |
| ------------------------------------------------------- | ------------------------------------------ | ----------------------------- |
| [Production, release, soak](cutover-runbook-release.md) | 4 Production and release, 5 Soak, Rollback | ship `v1.0.0` or roll it back |

After step 4.2 (production live) succeeded, unpublish the legacy Pages site:

```powershell
gh api -X DELETE repos/$R/pages
```

Naming and release-note rules are in the [version and tag policy](../agents/workflow.md#releases).
