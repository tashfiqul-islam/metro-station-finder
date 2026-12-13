# Production deploy runbook

Status: plan. Nothing here has been run. Decisions and sources are in [ADR-0012](../adr/0012-production-deploy.md); the workflow is `.github/workflows/production-deploy.yml`, its logic `scripts/release/production.ts`. Every write below is an owner action; an agent runs only the read-only checks in steps 5 (settings check), 6 and 9 (verification A). Commands are PowerShell or Git Bash.

```powershell
$R = "tashfiqul-islam/metro-station-finder"
```

The workflow is inert until step 5. Do the steps in this order; the order is the safety.

## 1. Create the `production` environment with the reviewer and policies

```powershell
$OWNER_ID = gh api users/tashfiqul-islam --jq .id
@"
{"reviewers":[{"type":"User","id":$OWNER_ID}],"prevent_self_review":false,"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}
"@ | gh api -X PUT repos/$R/environments/production --input -
gh api -X POST repos/$R/environments/production/deployment-branch-policies -f name='v*' -f type=tag
gh api -X POST repos/$R/environments/production/deployment-branch-policies -f name='main' -f type=branch
```

`prevent_self_review` stays false: the owner is the only reviewer and pushes the tag. The branch `feature/metro-rebuild` is deliberately not listed (ADR-0012 item 2).

## 2. Create a dedicated Cloudflare token and the environment secrets

In the Cloudflare dashboard create a new account API token for this account only (template "Edit Cloudflare Workers", or narrower once step 7 proves it works). Do not reuse the `preview` token. Then:

```powershell
gh secret set CLOUDFLARE_API_TOKEN --env production --repo $R      # paste the value at the prompt
gh variable set CLOUDFLARE_ACCOUNT_ID --env production --repo $R --body "<account id>"
```

Never put the token in a repository secret, a file, an issue or a chat. Rotate it before its expiry and record the date in [maintenance](maintenance.md). Every deploy checks the token first (step 5): it fails with the token inactive or with 14 days or less left.

## 3. Bootstrap the production Worker once (Cloudflare write, owner only)

`wrangler versions upload` fails for a Worker that does not exist, so the first version is a plain deploy of the commit you intend to ship. With the owner's own Wrangler login, from a clean checkout of that commit:

```powershell
mise exec -- bun run bootstrap
$env:METRO_REQUIRE_MAPS_KEY = "1"     # fail the build without a Maps key (step 10); the key comes from your root .env
mise exec -- bun run build
Remove-Item Env:METRO_REQUIRE_MAPS_KEY
mise exec -- bunx wrangler deploy --config apps/web/dist/metro_scaffold/wrangler.json --name metro-scaffold
```

The config sets top-level `workers_dev: false` and leaves `preview_urls` unset (only the `preview` environment sets it), so this exposes nothing yet. Check in the dashboard (Settings, Domains and Routes) that no workers.dev route or Version URL is enabled and that the Worker has no dashboard-only variables (the workflow uploads without `--keep-vars`, which would delete them).

## 4. Connect the custom domain (separate authorization)

The domain cutover is its own owner-authorized step ([cutover runbook](cutover-runbook.md) step 4). Connect it to the Worker `metro-scaffold`, then confirm `https://<domain>/` serves the app and an unknown `/api/x` answers the 404 envelope.

Redirect www to the apex (METRO-127, live; created through the Cloudflare API on the owner's request and verified with curl). Zone `metro-station-finder.com`, Redirect Rules ruleset `ab1a6ccc5ea3440fb18d9e42216de457` (phase `http_request_dynamic_redirect`), rule `0d1a854ae4084756b2fc142c2ca26e1f`: requests whose host is `www.metro-station-finder.com` get a 301 to `https://metro-station-finder.com` with the path and query preserved. The apex is canonical (`scripts/build/site-origin.ts`).

- Keep `www.metro-station-finder.com` attached to the Worker `metro-scaffold` as well as the apex. Both names are attached today; do not detach www when changing domains, and re-run the check after any domain change.
- Check (read-only): `curl.exe -sI https://www.metro-station-finder.com/` shows `301` and `location: https://metro-station-finder.com/`.
- Rollback (Cloudflare write, owner only): in the dashboard open the zone, Rules, Redirect Rules, and disable the rule (toggle) or delete it. Through the API, update or delete that single rule by its rule id inside ruleset `ab1a6ccc5ea3440fb18d9e42216de457`; do not replace or delete the whole ruleset, which would drop any other redirect rules. After disabling, www serves the Worker directly (it stays attached, as above).

## 5. Check the settings, then switch the workflow on (last)

First run the read-only settings check. It makes nine `gh api` GET calls and changes nothing; it must print only `PASS` lines and exit 0 before you set the variable. A repository-level Cloudflare secret or variable would let a run in an unprotected, auto-created `production` environment proceed, which is why the check fails on one.

```powershell
mise exec -- node scripts/release/production.ts check-settings $R
```

Expected output:

```text
PASS required reviewer: User:tashfiqul-islam (expected exactly User tashfiqul-islam, id <your id>)
PASS admin bypass: can_admins_bypass=true (reported only: a sole-admin owner can bypass protection rules either way)
PASS custom deployment policies: environment must use custom branch and tag policies
PASS tag policy: v* must be allowed
PASS branch policy: main must be allowed
PASS no unexpected policies: none
PASS no repository secret: Cloudflare names at repository level: none
PASS no repository variable: Cloudflare names at repository level: none
PASS no organization secret: Cloudflare names at organization level: none
PASS no organization variable: Cloudflare names at organization level: none
PASS environment secret: CLOUDFLARE_API_TOKEN exists in production
PASS environment variable: CLOUDFLARE_ACCOUNT_ID exists in production
```

The reviewer must be exactly one entry of type `User` with your numeric id; a team, a second reviewer or another user fails. Lists are read with `per_page=100`; an answer whose `total_count` exceeds the returned items fails as incomplete, because a Cloudflare name could sit on an unread page. For a personal account the two organization endpoints answer either 404 or, as observed live on 2026-11-05 for tashfiqul-islam/metro-station-finder, `gh: Validation Failed (HTTP 422)`. Only these exact `gh` status lines (404, or 422 with the message `Validation Failed`) count as no organization secrets or variables and print PASS; the 422 is a live observation, the 404 is Unverified against this account, and unit tests cover both. Every other result prints `FAIL read <path>: <gh status line>` (for example `FAIL read repos/<owner>/<repo>/actions/organization-secrets: gh: Forbidden (HTTP 403)`) and must be fixed or checked by hand in Settings, Secrets and variables. That holds for every endpoint on any error, and on the organization endpoints for any error except the two statuses above (a 401, 403, 500, a 422 with another message, a missing login or a network error). `can_admins_bypass` is reported, not enforced: as the sole admin you can bypass protection rules either way, so the reviewer gate protects against everyone else and against mistakes, not against you. Any `FAIL` line names what to fix (a missing reviewer or policy, a Cloudflare secret or variable at repository level, a missing environment secret). Do not set `PRODUCTION_DEPLOY_ENABLED` until it is clean. Only after that:

```powershell
gh variable set PRODUCTION_URL --repo $R --body "https://<domain>"          # origin only: https, no path, no query
gh variable set PRODUCTION_DEPLOY_ENABLED --repo $R --body "true"
```

Run it: push the stable tag `vX.Y.Z` on a commit of `main` that contains the workflow, or dispatch from `main` before the tag exists ([cutover runbook](cutover-runbook.md) step 4.1):

```powershell
gh workflow run production-deploy.yml --repo $R --ref main
```

Create the tag only on a commit that is already merged to `main`: the first steps of the job fail the run otherwise (`git merge-base --is-ancestor`), before any repository script runs. A tag on any other commit never deploys.

The lineage check accepts any commit that is an ancestor of `main`, so a tag on an older, already merged commit would deploy that older reviewed code. That is accepted. On the approval prompt, verify that the tag points at the commit you intend to ship (compare the commit SHA shown with the tag's commit and with the `main` commit you mean to release) before approving.

Approve the `production` prompt after checking the ref and commit. The job: checks that the token is active with more than 14 days left (METRO-174; `scripts/release/cloudflare-token-check.ts`, before the build and any upload); records the serving version; uploads the new version; stages it at 0 percent; smokes it through a version override; moves it to 100 percent; smokes (each smoke that names the commit also fails unless the served bundle holds a Maps key, step 10; the smoke after a rollback does not, because it may land on a version built before the key); soaks 120 seconds; smokes again. Any failure runs `wrangler rollback` to the recorded version and smokes that. On a tag run a green deploy is what lets the owner publish that tag's release ([workflow](workflow.md#releases)).

Queued runs: the workflow uses the concurrency group `production-deploy` with `cancel-in-progress: false`, so a running deploy is never cancelled by a newer one. GitHub still keeps only one _pending_ run per group and replaces an older pending run with a newer one, so a queued tag deploy can be dropped when a second run is queued behind it. After pushing a tag, open the Actions tab; if the run for your tag is missing or cancelled, re-run it (or dispatch again from `main`). Never queue two deploys at once.

Re-runs: each Worker version gets the tag `<first 12 characters of the commit>-<run id>-<attempt>`, so a re-run of the same run has a new attempt number. Whether Cloudflare would accept a duplicate tag is Unverified, which is why the attempt is part of the label.

If a run is cancelled or times out after staging, the rollback step runs; if it was cancelled earlier nothing changed. In either case look at the job summary for the recorded previous version.

To switch it off at any time: `gh variable set PRODUCTION_DEPLOY_ENABLED --repo $R --body "false"`.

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

## 9. Rate-limit the vitals endpoint (METRO-174, Cloudflare write, owner only)

`POST /api/vitals` accepts anonymous beacons and every one is a Worker request and a log line ([ADR-0019](../adr/0019-telemetry-endpoint.md)). No rate-limiting rule exists yet. An agent never creates it; the owner does it in the dashboard.

What the Free plan allows (Web-verified 2026-12-13, [Cloudflare rate limiting rules](https://developers.cloudflare.com/waf/rate-limiting-rules/) availability table, and its [create-in-dashboard](https://developers.cloudflare.com/waf/rate-limiting-rules/create-zone-dashboard/) page): one rule per zone; counting period fixed at 10 seconds; mitigation timeout fixed at 10 seconds; the action runs for the mitigation period; the only counting characteristic is the client IP; expression fields are Path and Verified Bot; no custom response body. The account is on Workers Free and the zone on Free Website, so these limits apply. Not claimed here because the pages do not state it: that the Free plan offers the Block action (dashboard check), and that the Starts-with operator is offered on Path (use Contains if not).

What that can and cannot do. It caps one IP at the threshold per 10 seconds and blocks that IP for the next 10. It does not stop a flood spread over many IPs, and it uses the zone's only free rule, so no second rule (for example for `/api/*`) can be added without a paid plan. A block happens before the Worker runs (Inferred from the WAF running ahead of Workers; not tested here), so blocked beacons should not count as Worker requests. Phones behind a shared carrier address can share an IP, so the threshold is deliberately loose.

Create it (Cloudflare dashboard, zone `metro-station-finder.com`, Security, Security rules, Create rule, Rate limiting rules):

- Name: `vitals per-IP limit`
- Expression (edit as expression): `starts_with(http.request.uri.path, "/api/vitals")`
- Characteristics: IP (the only choice on Free)
- Requests: `30` per `10 seconds`. A page view sends at most three reports (LCP, INP, CLS), so 30 allows about ten page views from one address within 10 seconds.
- Action: Block, duration 10 seconds (the only duration on Free)

Percent-encoding caveat (ADR-0019): the route answers `/api/%76itals` as `/api/vitals`, so a rule that only matched the literal path could be bypassed. Cloudflare's URL normalization of incoming URLs is on by default with the RFC 3986 type and runs before WAF custom rules, Workers and Access; whether it also runs before rate limiting rules is Unverified (the pages name the others, not rate limiting). Do not assume it: run check C below. If the encoded path is not limited, tell the CTO; the Free plan has no field that decodes the path.

Verification. Only A is read-only: it reads the rule from Cloudflare. B and C are not: each sends 60 real GET requests from your address at once, which the Worker answers 405 (nothing is stored), and when the rule works Cloudflare really blocks your own IP for 10 seconds (429). The owner runs B and C, not an agent, and only after the rule exists:

A. The rule exists and is enabled. Use a token with only "Zone, Zone WAF, Read" in `$env:CF_READ_TOKEN`, and the zone id from the dashboard overview:

```powershell
$Z = "<zone id>"
curl.exe -s -H "Authorization: Bearer $env:CF_READ_TOKEN" "https://api.cloudflare.com/client/v4/zones/$Z/rulesets/phases/http_ratelimit/entrypoint" | ConvertFrom-Json | ForEach-Object { $_.result.rules | Select-Object description, expression, action, enabled, ratelimit | ConvertTo-Json -Depth 5 }
```

Expect one rule with the expression above, `action` `block`, `enabled` true and `ratelimit` with `period` 10, `requests_per_period` 30, `mitigation_timeout` 10.

B. It blocks the plain path. Sixty parallel requests inside one window; expect both `405` (the Worker) and `429` (Cloudflare) in the counts. Wait 15 seconds afterwards before check C:

```powershell
1..60 | ForEach-Object -Parallel { curl.exe -s -o NUL -w "%{http_code}" "https://metro-station-finder.com/api/vitals" } -ThrottleLimit 60 | Group-Object | Select-Object Name, Count
```

C. It blocks the encoded path (the caveat). Same command with `/api/%76itals`; expect `429` among the answers. Only `405` means the rule can be bypassed:

```powershell
1..60 | ForEach-Object -Parallel { curl.exe -s -o NUL -w "%{http_code}" "https://metro-station-finder.com/api/%76itals" } -ThrottleLimit 60 | Group-Object | Select-Object Name, Count
```

Rollback: in the same dashboard page disable or delete the rule. Nothing else depends on it.

## 10. Maps key for deploy builds (planning#173, owner only)

The Maps key is baked into the bundle at build time as `VITE_GOOGLE_MAPS_API_KEY` ([ADR-0009](../adr/0009-maps-provider-design.md)). It is public once built; its safety is the referrer and API restrictions set on it in Google, never secrecy. Each deploy build reads the secret of its own GitHub environment and passes it to the build step only (never workflow or job `env`, never a repository secret):

| Build                                                                                    | Environment  | Secret name                | Key                                                                                                                                                        |
| ---------------------------------------------------------------------------------------- | ------------ | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Production deploy (`production-deploy.yml`, step "Build with the default configuration") | `production` | `VITE_GOOGLE_MAPS_API_KEY` | production key: referrers `https://metro-station-finder.com/*` and `https://www.metro-station-finder.com/*`; Maps JavaScript, Places (New) and Routes only |
| Preview (`quality.yml`, job `preview`, step "Build the preview environment")             | `preview`    | `GOOGLE_MAPS_API_KEY`      | the dev key                                                                                                                                                |

```powershell
gh secret set VITE_GOOGLE_MAPS_API_KEY --env production --repo $R      # paste the value at the prompt
gh secret set GOOGLE_MAPS_API_KEY --env preview --repo $R              # paste the value at the prompt
gh secret list --env production --repo $R                              # read-only: names and dates, never values
gh secret list --env preview --repo $R
```

Rotate = replace the environment secret with the same command, then rebuild: a production key change takes effect with the next deploy (push a new stable tag or dispatch from `main`), a preview key change with the next push to a pull request. Revoke the old key in the Google console only after the new deploy's smoke is green. Create keys and set restrictions in the Google console yourself; an agent never does.

Fail closed (both layers need the secret to exist):

- The deploy build steps set `METRO_REQUIRE_MAPS_KEY=1`. With it, `vite build` fails when the key is missing or blank (`scripts/build/maps-key.ts`). Without it (the Quality build, `bun run smoke`, local builds) a missing key stays allowed, because those builds have none. The Cloudflare token is never in the build step; the Maps key is never in a Wrangler step.
- `node scripts/release/production.ts smoke` loads the page's `/assets/*.js` scripts and modulepreload chunks and fails unless one holds a string shaped like a Google API key (`AIza` and 35 URL-safe characters). It never prints the key or any script text. A key of another shape would fail it; update the pattern in `scripts/release/preview.ts` if Google changes the format.
- A missing secret reaches the build as an empty string, so the build fails before any upload (Context7-verified against docs.github.com, 2026-12-13: an unset secret expands to an empty string). The preview deploy is a same-repository, non-bot pull request job (ADR-0006, METRO-47), so a fork run never gets the `preview` secrets; the job is outside the required aggregate, so a missing preview key does not block merges.
