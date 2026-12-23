# Production deploy runbook

Decisions and sources: [ADR-0012](../adr/0012-production-deploy.md). The workflow is `.github/workflows/production-deploy.yml`; its logic is `scripts/release/production.ts`. Every write below is an owner action. An agent runs only the read-only checks. Commands are PowerShell.

```powershell
$R = "tashfiqul-islam/metro-station-finder"
```

## Deploy

1. Read the settings back (read-only). The Cloudflare names must exist only in the `production` environment: a repository-level one would let a run in an unprotected, auto-created environment proceed.

   ```powershell
   gh api repos/$R/environments/production --jq '.protection_rules[] | select(.type == "required_reviewers") | .reviewers[].reviewer.login'   # exactly your login
   gh api repos/$R/environments/production/deployment-branch-policies --jq '.branch_policies[] | "\(.type) \(.name)"'   # branch main and tag v*
   gh secret list --repo $R; gh variable list --repo $R                     # no CLOUDFLARE_* name at repository level
   gh secret list --repo $R --env production; gh variable list --repo $R --env production   # CLOUDFLARE_API_TOKEN secret, CLOUDFLARE_ACCOUNT_ID variable
   ```

   Do not deploy until every line matches.

2. Start a run. Push a stable tag `vX.Y.Z` on a commit already merged to `main` (any other commit fails the guard step), or dispatch from `main`:

   ```powershell
   gh workflow run production-deploy.yml --repo $R --ref main
   ```

3. Approve the `production` prompt only after checking that the commit shown is the one you mean to ship. The lineage check accepts any ancestor of `main`, so an old tag would deploy old code.

The job checks the Cloudflare token (active, more than 14 days left), records the serving version, uploads the new version, stages it at 0 percent, smokes it through a version override, moves it to 100 percent, smokes, soaks 120 seconds and smokes again. Any failure runs `wrangler rollback` to the recorded version and smokes that. A smoke that names the commit also fails unless the bundle holds a Maps key.

- Queued runs: the concurrency group never cancels a running deploy, but GitHub keeps one pending run per group. Never queue two deploys; if your tag's run is missing or cancelled, re-run it.
- Each Worker version is tagged `<12-character commit>-<run id>-<attempt>`.
- Off switch: `gh variable set PRODUCTION_DEPLOY_ENABLED --repo $R --body "false"`.

## Roll back by hand

For a problem found after the automatic smokes:

```powershell
mise exec -- bunx wrangler deployments list --name metro-station-finder
mise exec -- bunx wrangler rollback <version-id> --name metro-station-finder --message "reason"
```

A rollback does not change bindings or stored data. `main` is never rewritten: fix forward with a reviewed pull request. To retract a published release, see the [release runbook](cutover-runbook.md#rollback).

## Maps key for deploy builds

The key is baked into the bundle at build time as `VITE_GOOGLE_MAPS_API_KEY` ([ADR-0009](../adr/0009-maps-provider-design.md)). It is public once built; its referrer and API restrictions in Google protect it, not secrecy.

| Build                                  | Environment  | Secret                     | Key                                                                                         |
| -------------------------------------- | ------------ | -------------------------- | ------------------------------------------------------------------------------------------- |
| Production (`production-deploy.yml`)   | `production` | `VITE_GOOGLE_MAPS_API_KEY` | production key: referrers on the apex and `www`; Maps JavaScript, Places (New), Routes only |
| Preview (`quality.yml`, job `preview`) | `preview`    | `GOOGLE_MAPS_API_KEY`      | the dev key                                                                                 |

```powershell
gh secret set VITE_GOOGLE_MAPS_API_KEY --env production --repo $R   # paste the value at the prompt
gh secret set GOOGLE_MAPS_API_KEY --env preview --repo $R
gh secret list --env production --repo $R                           # names and dates only
```

Rotate by replacing the secret, then redeploy. Revoke the old key in the Google console only after the new deploy's smoke is green. Deploy builds set `METRO_REQUIRE_MAPS_KEY=1`, so a missing key fails the build before any upload (`scripts/build/maps-key.ts`).

## Domain and redirect

The Worker `metro-station-finder` serves the apex `metro-station-finder.com` (canonical, `scripts/build/site-origin.ts`) and `www`, once the [release runbook](cutover-runbook.md) step 2 has moved them from `metro-scaffold`. A Cloudflare Redirect Rule sends `www` to the apex with a 301, keeping path and query. Keep both names attached to the Worker. Check: `curl.exe -sI https://www.metro-station-finder.com/` shows `301` and `location: https://metro-station-finder.com/`. To undo, disable that one rule in the dashboard (zone, Rules, Redirect Rules); never delete the whole ruleset.

Share image: `https://metro-station-finder.com/og/og-default.png` must answer 200 `image/png`. After changing `apps/web/brand/og-default.svg`, paste the page URL into the Facebook Sharing Debugger and LinkedIn Post Inspector and scrape again.

## Vitals rate limit (owner, Cloudflare dashboard)

`POST /api/vitals` takes anonymous beacons ([ADR-0019](../adr/0019-telemetry-endpoint.md)). The Free plan allows one rate-limiting rule per zone, 10-second periods, IP only. Create it under zone, Security, Security rules, Rate limiting rules:

- Name `vitals per-IP limit`; expression `starts_with(http.request.uri.path, "/api/vitals")`; 30 requests per 10 seconds; action Block for 10 seconds.
- The route also answers `/api/%76itals`. Check that the rule blocks the encoded path too: send 60 parallel requests to it and expect some `429` answers. Only `405` means the rule can be bypassed.
- Undo: disable or delete the rule. Nothing else depends on it.

## Rebuild from nothing

Only if the environment or Worker is lost: create the `production` environment with the owner as the only reviewer and the `v*` tag and `main` branch policies; create a dedicated Cloudflare token for this account only (template "Edit Cloudflare Workers"; never the `preview` token) and set it as the environment secret; bootstrap the Worker once with a plain `wrangler deploy` of a built commit (`versions upload` fails for a Worker that does not exist); connect the domain; set `PRODUCTION_URL` (origin only) and `PRODUCTION_DEPLOY_ENABLED=true` last, after the settings read-back matches.
