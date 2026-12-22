# Release runbook, part 2: production, release, soak, rollback

Part 2 of the [release runbook](cutover-runbook.md). It holds steps 4 and 5 and the rollback. Set `$R` and `$TAG` as in the [release runbook](cutover-runbook.md). Every command below is text for the repository owner to run after saying go; an agent runs only the read-only checks. Stop at the first unexpected output. Never force-push, never move a tag, never skip a step to save time.

## 4. Production, then the release

1. Freeze and preflight, before any deploy. From now until the tag exists (step 4.3), merge nothing into `main`: hold every pull request and do not press "Update branch". `production-deploy` deploys the head of `main` at dispatch, and the checks below read the current head, so both must stay on one commit. Check the release scope in the Metro project: every planning issue whose Release field is `v1.0.0` is Done, or will be named under the `Deferred` heading of the notes ([policy](../agents/workflow.md#releases)). Then record the release commit and run the read-only checks:

   ```powershell
   $MAIN_SHA = gh api repos/$R/branches/main --jq .commit.sha
   gh run list --repo $R --workflow quality.yml --commit $MAIN_SHA --json conclusion --jq '.[].conclusion'   # must include success
   gh api repos/$R/git/ref/tags/$TAG                                              # must fail with HTTP 404: the tag is free
   gh api repos/$R/git/ref/tags/v0.0.2 --jq .ref                                  # must print refs/tags/v0.0.2 (the notes start tag)
   ```

   The repository ruleset enforces branch protection and required checks on `main`, so they need no check here. Any other output: stop, no deploy, no tag.

2. Deploy `MAIN_SHA` to production with the METRO-57 workflow and run its smoke. This must succeed on exactly `MAIN_SHA`, or stop: no tag and no release. The workflow and its owner setup are in the [deploy runbook](deploy-runbook.md) and [ADR-0012](../adr/0012-production-deploy.md): after its setup steps, `gh workflow run production-deploy.yml --repo $R --ref main`.
3. Read back the head of `main` and stop if it moved; then tag `MAIN_SHA` and push the tag. The freeze from step 4.1 ends once the tag exists. The push runs `production-deploy` on the tag: approve the `production` prompt after checking ref and commit, and wait until the run is green.

   ```powershell
   if ((gh api repos/$R/branches/main --jq .commit.sha) -ne $MAIN_SHA) { throw "main moved since step 4.1: stop, no tag" }
   git fetch origin
   git tag -s $TAG $MAIN_SHA -m $TAG
   git push origin $TAG
   gh api repos/$R/commits/$TAG --jq .sha                                          # must equal $MAIN_SHA
   gh api "repos/$R/deployments?environment=production&sha=$MAIN_SHA" --jq '.[].id'   # then check a status is success
   ```

4. Create the draft from the existing tag, with GitHub's generated notes since `v0.0.2` ([ADR-0027](../adr/0027-github-native-releases.md)); `--verify-tag` stops if the tag is missing, so the release never creates a tag:

   ```powershell
   gh release create $TAG --repo $R --verify-tag --draft --generate-notes --notes-start-tag v0.0.2 --title $TAG
   gh release view $TAG --repo $R --json tagName,isDraft,isPrerelease
   ```

5. Edit the draft on GitHub: keep the generated pull request list, add the METRO tickets and a `Deferred` heading naming every in-scope issue that is not Done. Then publish and read it back:

   ```powershell
   gh release edit $TAG --repo $R --draft=false --latest
   gh release view $TAG --repo $R --json tagName,isDraft,isPrerelease,publishedAt
   ```

   Move the Release field of each issue under `Deferred` to the next version.

## 5. Soak

Watch the release for at least 24 hours and until the first scheduled `cloudflare-token-check` run (Mondays 06:17 UTC) after it has succeeded on `main`. The first scheduled `dependency-audit` and `codeql` runs on `main` should also have finished; a red scheduled run is an advisory to triage, not a rollback trigger (`dependency-audit` is advisory; the CodeQL checks are required on pull requests, not on the schedule). Watch: Quality gates on `main`, production health, Renovate, the dashboard.

Uptime gate, before the soak ends (the probe goes quiet, not red, if any part is missing):

```powershell
gh variable list --repo $R | Select-String PRODUCTION_URL                     # the variable is set
gh workflow run uptime-probe.yml --repo $R --ref main                          # then watch it: it must finish green
gh run list --repo $R --workflow uptime-probe.yml --event schedule --limit 1 --json conclusion,createdAt   # success, under 2 hours old, not skipped
```

## Rollback

The rollback owner is the repository owner. The deployment rollback is `wrangler rollback` on the production Worker only (METRO-57 procedure). `main` is never rewritten; fix forward by a reviewed pull request. A faulty version number is never reused; if the faulty release was published, delete it and its tag (`gh release delete $TAG --repo $R --cleanup-tag --yes`) and release the next number. Immutable releases were turned on 2026-12-16 (repository setting). While they are on, a published tag name can never be reused, so read the draft carefully before publishing.
