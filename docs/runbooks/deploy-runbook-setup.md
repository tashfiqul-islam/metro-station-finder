# Production deploy runbook, part 1: environment, token, bootstrap, domain, switch on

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

Never put the token in a repository secret, a file, an issue or a chat. Rotate it before its expiry and record the date in [maintenance](../agents/maintenance.md). Every deploy checks the token first (step 5): it fails with the token inactive or with 14 days or less left.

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

The domain cutover is its own owner-authorized step ([cutover runbook](cutover-runbook-release.md) step 4). Connect it to the Worker `metro-scaffold`, then confirm `https://<domain>/` serves the app and an unknown `/api/x` answers the 404 envelope.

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

Run it: push the stable tag `vX.Y.Z` on a commit of `main` that contains the workflow, or dispatch from `main` before the tag exists ([cutover runbook](cutover-runbook-release.md) step 4.1):

```powershell
gh workflow run production-deploy.yml --repo $R --ref main
```

Create the tag only on a commit that is already merged to `main`: the first steps of the job fail the run otherwise (`git merge-base --is-ancestor`), before any repository script runs. A tag on any other commit never deploys.

The lineage check accepts any commit that is an ancestor of `main`, so a tag on an older, already merged commit would deploy that older reviewed code. That is accepted. On the approval prompt, verify that the tag points at the commit you intend to ship (compare the commit SHA shown with the tag's commit and with the `main` commit you mean to release) before approving.

Approve the `production` prompt after checking the ref and commit. The job: checks that the token is active with more than 14 days left (METRO-174; `scripts/release/cloudflare-token-check.ts`, before the build and any upload); records the serving version; uploads the new version; stages it at 0 percent; smokes it through a version override; moves it to 100 percent; smokes (each smoke that names the commit also fails unless the served bundle holds a Maps key, step 10; the smoke after a rollback does not, because it may land on a version built before the key); soaks 120 seconds; smokes again. Any failure runs `wrangler rollback` to the recorded version and smokes that. On a tag run a green deploy is what lets the owner publish that tag's release ([workflow](../agents/workflow.md#releases)).

Queued runs: the workflow uses the concurrency group `production-deploy` with `cancel-in-progress: false`, so a running deploy is never cancelled by a newer one. GitHub still keeps only one _pending_ run per group and replaces an older pending run with a newer one, so a queued tag deploy can be dropped when a second run is queued behind it. After pushing a tag, open the Actions tab; if the run for your tag is missing or cancelled, re-run it (or dispatch again from `main`). Never queue two deploys at once.

Re-runs: each Worker version gets the tag `<first 12 characters of the commit>-<run id>-<attempt>`, so a re-run of the same run has a new attempt number. Whether Cloudflare would accept a duplicate tag is Unverified, which is why the attempt is part of the label.

If a run is cancelled or times out after staging, the rollback step runs; if it was cancelled earlier nothing changed. In either case look at the job summary for the recorded previous version.

To switch it off at any time: `gh variable set PRODUCTION_DEPLOY_ENABLED --repo $R --body "false"`.
