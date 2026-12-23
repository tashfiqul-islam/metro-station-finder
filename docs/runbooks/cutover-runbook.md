# Release runbook (v1.0.0)

The first production release. Every command is for the owner to run; an agent runs only the read-only checks. Stop at the first unexpected output. Never force-push, move a tag or skip a step. Naming and release-note rules: [workflow](../agents/workflow.md#releases).

```powershell
$R = "tashfiqul-islam/metro-station-finder"
$TAG = "v1.0.0"
```

## 1. Freeze and preflight

Until the tag exists, merge nothing into `main` and do not press "Update branch". Check that every planning issue whose Release field is `v1.0.0` is Done or will be listed under `Deferred` in the notes.

```powershell
$MAIN_SHA = gh api repos/$R/branches/main --jq .commit.sha
gh run list --repo $R --workflow quality.yml --commit $MAIN_SHA --json conclusion --jq '.[].conclusion'   # must include success
gh api repos/$R/git/ref/tags/$TAG                                              # must fail with HTTP 404: the tag is free
gh api repos/$R/git/ref/tags/v0.0.2 --jq .ref                                  # must print refs/tags/v0.0.2 (the notes start tag)
```

The ruleset enforces branch protection and required checks on `main`, so they need no check here. Any other output: stop, no deploy, no tag.

## 2. Move the domains to the Worker `metro-station-finder` (once)

planning#342 renamed the production Worker from `metro-scaffold` to `metro-station-finder`. The old Worker still holds the custom domains `metro-station-finder.com` and `www.metro-station-finder.com`. The deploy workflow cannot create a Worker (`versions upload` needs one), and its staged smoke reaches the new version only through `PRODUCTION_URL`. So bootstrap the new Worker and move both domains before section 3. Skip this step if `metro-scaffold` no longer exists.

1. In a clean checkout of `MAIN_SHA`, build and deploy the new Worker with both domains in one command. Wrangler asks "Custom Domains already exist for these domains ... Update them to point to this script instead?": answer yes. That re-points each domain in place (`override_existing_origin`), with no gap and no removal. Checked in the locked Wrangler 4.176.2, `publishCustomDomains`; without a terminal it overrides without asking.

   Paste the whole block at once. It runs as one script block, so any failure ends it before anything deploys, and its error settings stay inside it. It refuses a missing `MAIN_SHA`, a dirty tree, a checkout that is not `MAIN_SHA` and an empty key. It runs from the repository root, whatever folder you paste it in. It deletes `apps/web/dist` before building, so a stale build can never be deployed. It removes the key from the environment as soon as the build ends, so `wrangler deploy` never inherits it; `finally` removes it again on any failure.

   ```powershell
   & {
     $ErrorActionPreference = 'Stop'; $PSNativeCommandUseErrorActionPreference = $true
     if ($MAIN_SHA -notmatch '^[0-9a-f]{40}$') { throw 'MAIN_SHA is not set: run step 1 in this session' }
     Set-Location (git rev-parse --show-toplevel)
     if (git status --porcelain) { throw 'The working tree is not clean' }
     git fetch origin; if ($LASTEXITCODE) { throw 'git fetch failed' }
     git switch --detach $MAIN_SHA; if ($LASTEXITCODE) { throw 'git switch failed' }
     if ((git rev-parse HEAD) -ne $MAIN_SHA) { throw 'HEAD is not MAIN_SHA' }
     mise exec -- bun run bootstrap; if ($LASTEXITCODE) { throw 'bootstrap failed' }
     mise exec -- bunx wrangler login; if ($LASTEXITCODE) { throw 'wrangler login failed' }
     try {
       $env:VITE_GOOGLE_MAPS_API_KEY = Read-Host -MaskInput 'production Maps key'
       if ([string]::IsNullOrWhiteSpace($env:VITE_GOOGLE_MAPS_API_KEY)) { throw 'empty Maps key: nothing built or deployed' }
       $env:METRO_REQUIRE_MAPS_KEY = '1'
       if (Test-Path apps/web/dist) { Remove-Item -LiteralPath apps/web/dist -Recurse -Force }
       mise exec -- bun run build; if ($LASTEXITCODE) { throw 'build failed: nothing deployed' }
       Remove-Item Env:VITE_GOOGLE_MAPS_API_KEY, Env:METRO_REQUIRE_MAPS_KEY
       mise exec -- bunx wrangler deploy --config apps/web/dist/metro_station_finder/wrangler.json --var "PREVIEW_SHA:$MAIN_SHA" --domain metro-station-finder.com --domain www.metro-station-finder.com
       if ($LASTEXITCODE) { throw 'wrangler deploy failed' }
     } finally {
       Remove-Item Env:VITE_GOOGLE_MAPS_API_KEY, Env:METRO_REQUIRE_MAPS_KEY -ErrorAction Ignore
     }
   }
   ```

   `PREVIEW_SHA` makes the API answer `x-preview-sha`, so block 2.2 below can prove which commit serves. Section 3 uploads its own version with its own `PREVIEW_SHA`, which replaces this one.

2. Check that the apex serves `MAIN_SHA` from the new Worker and that www answers a 301 to the apex. The block throws on the first mismatch. It does not prove which Worker holds www: the www Redirect Rule answers before any Worker runs. Section 6 checks that in the dashboard before it deletes `metro-scaffold`.

   ```powershell
   & {
     $apex = curl.exe -s -o NUL -w '%{http_code}' https://metro-station-finder.com/
     if ($apex -ne '200') { throw "apex answered $apex, expected 200" }
     $www = curl.exe -s -o NUL -w '%{http_code} %{redirect_url}' https://www.metro-station-finder.com/
     if ($www -ne '301 https://metro-station-finder.com/') { throw "www answered '$www', expected a 301 to the apex" }
     $line = curl.exe -s -D - -o NUL https://metro-station-finder.com/api/does-not-exist | Select-String '^x-preview-sha:\s*(\S+)'
     $sha = if ($line) { $line.Matches[0].Groups[1].Value } else { '' }
     if ($sha -ne $MAIN_SHA) { throw "x-preview-sha is '$sha', expected $MAIN_SHA" }
     'Step 2 checks passed'
   }
   ```

Fallback if the deploy fails at the domains: run the same deploy again and answer yes to the prompt. Last resort only: Dashboard, Workers & Pages, `metro-scaffold`, Settings, Domains & Routes, remove both custom domains. Then open `metro-station-finder` straight away and add both (Add, Custom domain). The site is down between the two.

Log out of Wrangler in both cases: when block 2.1 (the deploy) fails and you stop, and when step 2 is complete, after any fallback. Run `mise exec -- bunx wrangler logout`.

Nothing else is bound to the Worker name. The www Redirect Rule and the vitals rate-limiting rule match host and path. The `ratelimits` namespaces belong to the account. `PRODUCTION_URL`, the Maps key referrers and the uptime probe use the domain. Workers Logs from before the move stay under `$workers.scriptName` `metro-scaffold` until retention ends; filter on `metro-station-finder` afterwards.

Undo until step 6 ends: in the dashboard, remove both domains from `metro-station-finder` and add them to `metro-scaffold`.

## 3. Deploy `MAIN_SHA`

Dispatch the [production deploy](deploy-runbook.md) from `main` and wait for green on exactly `MAIN_SHA`. Otherwise stop: no tag, no release.

## 4. Tag

```powershell
if ((gh api repos/$R/branches/main --jq .commit.sha) -ne $MAIN_SHA) { throw "main moved: stop, no tag" }
git fetch origin
git tag -s $TAG $MAIN_SHA -m $TAG
git push origin $TAG
gh api repos/$R/commits/$TAG --jq .sha                                             # must equal $MAIN_SHA
gh api "repos/$R/deployments?environment=production&sha=$MAIN_SHA" --jq '.[].id'   # a status must be success
```

The tag push runs the deploy again: approve it and wait for green. The freeze ends here.

## 5. Release

Create a draft from the existing tag ([ADR-0027](../adr/0027-github-native-releases.md)); `--verify-tag` stops if the tag is missing:

```powershell
gh release create $TAG --repo $R --verify-tag --draft --notes-file notes.md --title "Metro Station Finder $TAG"
```

Before the draft, merge a docs PR with the version poster: `docs/assets/releases/$TAG-poster.png` (light) and `$TAG-poster-dark.png`, laid out at 1600 x 900, captured at device scale 2 and reduced to 256 colours (as for the share image in [brand](../product/brand.md)), from the template `docs/assets/releases/v1.0.0-poster.html` (no network references, no keys; swap the version, the promise and the feature labels). The poster title and the release title both read `Metro Station Finder vX.Y.Z`. `notes.md` opens with the poster as a `<picture>` (dark source for `prefers-color-scheme: dark`, light `<img>`) linked as `https://github.com/$R/raw/main/docs/assets/releases/...`, then a hand-written summary by feature area. No commit or PR list and no private ticket references: name deferred work in plain words under a `Deferred` heading. Immutable releases are on, so check the target before publishing; a published tag name can never be reused.

```powershell
gh release edit $TAG --repo $R --draft=false --latest
gh release view $TAG --repo $R --json tagName,isDraft,publishedAt
```

Move the Release field of each deferred issue to the next version. Then unpublish the legacy Pages site: `gh api -X DELETE repos/$R/pages`.

## 6. Soak

Watch for at least 24 hours: Quality gates on `main`, production health, the scheduled checks. The uptime probe stays disabled until the first production deploy; enable it now, then confirm it runs green before the soak ends ([uptime runbook](uptime-runbook.md)):

```powershell
gh workflow enable uptime-probe.yml --repo $R
gh workflow run uptime-probe.yml --repo $R --ref main
gh run list --repo $R --workflow uptime-probe.yml --event schedule --limit 1 --json conclusion,createdAt
```

After a green soak, check that the move held: Dashboard, Workers & Pages, `metro-station-finder`, Settings, Domains & Routes must list both `metro-station-finder.com` and `www.metro-station-finder.com`. If either is missing, stop: add it there before deleting anything. Then delete the old Workers. Preview cleanup now deletes only `metro-station-finder-pr-<number>`, so it never finds an old-prefix preview. On 2026-12-23 `metro-scaffold-pr-299` was the only one, but a pull request opened before this rename may have added more. List them in the dashboard (Workers & Pages, search `metro-scaffold-pr-`) and delete each by name, then delete the old production Worker:

```powershell
mise exec -- bunx wrangler delete --name metro-scaffold-pr-<number>   # once per Worker the list shows
mise exec -- bunx wrangler delete --name metro-scaffold
```

Search `metro-scaffold` again: the list must be empty.

## Rollback

Roll the Worker back with `wrangler rollback` ([deploy runbook](deploy-runbook.md#roll-back-by-hand)). `main` is never rewritten; fix forward. A faulty version number is never reused: delete the release and its tag (`gh release delete $TAG --repo $R --cleanup-tag --yes`) and release the next number.
