# Production deploy runbook, part 2: checks, rollback, share image

Part 2 of the [deploy runbook](deploy-runbook.md). It holds sections 6 to 8. Set `$R` as in [part 1](deploy-runbook-setup.md). Every write below is an owner action; an agent runs only the read-only checks in steps 5 (settings check), 6 and 9 (verification A).

## 6. Read-only checks (safe for an agent)

```powershell
gh api repos/$R/environments/production --jq '{reviewers: [.protection_rules[]? | select(.type=="required_reviewers") | .reviewers[].reviewer.login], policy: .deployment_branch_policy}'
gh api repos/$R/environments/production/deployment-branch-policies --jq '.branch_policies[] | {name, type}'
gh variable list --repo $R
gh api "repos/$R/deployments?environment=production&sha=<commit>" --jq '.[].id'     # what the owner checks before publishing
gh api repos/$R/deployments/<id>/statuses --jq '.[].state'                         # needs a "success"
```

Expect exactly one reviewer (`tashfiqul-islam`), policies `v*` (tag) and `main` (branch), and no repository secret holding a Cloudflare token.

## 7. Manual rollback and first-run checks

Automatic rollback covers a failed smoke. For a problem found later:

```powershell
mise exec -- bunx wrangler deployments list --name metro-scaffold
mise exec -- bunx wrangler rollback <version-id> --name metro-scaffold --message "reason"
```

A rollback does not change bindings or stored data ([Cloudflare](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/), Web-verified 2026-11-05). It does not undo the GitHub deployment record; if the release must be retracted, follow the rollback section of the [cutover runbook](cutover-runbook.md).

After the first production deploy succeeds, re-enable the uptime probe, disabled until then: `gh workflow enable uptime-probe.yml --repo $R` ([uptime runbook](uptime-runbook.md)).

The first real run proves these Unverified points; if a step fails the job stops or rolls back, and the fix is a reviewed change to the workflow or `scripts/release/production.ts`: the live JSON of `wrangler deployments status --json` (the parser `currentVersionId` follows the installed Wrangler source and fails closed on anything else), that `versions deploy` accepts `@0%`, that the version override also selects the static asset set for `/`, and that the token has every permission it needs. Live verification with a throwaway tag is not part of METRO-57.

## 8. Share image check (METRO-122, after the first deploy and after any change to `apps/web/brand/og-default.svg`)

The share image is served at `https://metro-station-finder.com/og/og-default.png` (apex, canonical; the origin is one constant in `scripts/build/site-origin.ts`). Until the first production deploy that URL answers with the old scaffold or a 404. After a deploy:

```powershell
curl.exe -sI https://metro-station-finder.com/og/og-default.png            # expect 200 and content-type: image/png
curl.exe -s https://metro-station-finder.com/ | Select-String 'og:image|canonical|og:url'   # all three on https://metro-station-finder.com
```

- Not served from the service worker: the worker ignores the path and the build excludes it from the precache, so in a browser the request must show no "(ServiceWorker)" label in the Network panel.
- Owner step, the only real proof the card works: paste the page URL once into the Facebook Sharing Debugger and the LinkedIn Post Inspector, and confirm the 1200 x 630 image and alt text appear. Scrapers cache, so use their "scrape again" button after a change.
- `https://www.metro-station-finder.com/` answers a 301 to the apex. The redirect is live (METRO-127; rule in step 4). Check: `curl.exe -sI https://www.metro-station-finder.com/` must show `301` and `location: https://metro-station-finder.com/`.
