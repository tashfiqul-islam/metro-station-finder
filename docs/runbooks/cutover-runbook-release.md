# Default-branch cutover runbook, part 2: production, release, delete master, rollback

Part 2 of the [cutover runbook](cutover-runbook.md). It holds steps 4 to 6 and the rollback by stage. Set `$R` and `$TAG` as in [part 1](cutover-runbook-switch.md). Every command below is text for the repository owner to run after saying go; an agent runs only the read-only preflight. Stop at the first unexpected output. Never force-push, never move a tag, never skip a step to save time.

## 4. Production, then the release

1. Deploy `MAIN_SHA` to production with the METRO-57 workflow and run its smoke. This must succeed on exactly `MAIN_SHA`, or stop: no tag and no release. The workflow and its owner setup are in the [deploy runbook](deploy-runbook.md) and [ADR-0012](../adr/0012-production-deploy.md): after its setup steps, `gh workflow run production-deploy.yml --repo $R --ref main`.
2. Check the release scope in the Metro project: every planning issue whose Release field is `v1.0.0` is Done, or will be named under the `Deferred` heading of the notes ([policy](../agents/workflow.md#releases)).
3. Tag the exact commit and push the tag. The push runs `production-deploy` on the tag: approve the `production` prompt after checking ref and commit, and wait until the run is green.

   ```powershell
   git fetch origin
   git tag -s $TAG <MAIN_SHA> -m $TAG
   git push origin $TAG
   gh api repos/$R/commits/$TAG --jq .sha                                          # must equal MAIN_SHA
   gh api "repos/$R/deployments?environment=production&sha=<MAIN_SHA>" --jq '.[].id'   # then check a status is success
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

Keep `master` for at least 24 hours and until the first scheduled `cloudflare-token-check` run (Mondays 06:17 UTC) has succeeded on `main`; at most 14 days. The first scheduled `dependency-audit` and `codeql` runs on `main` should also have finished; a red scheduled run is an advisory to triage, not a rollback trigger (`dependency-audit` is advisory; the CodeQL checks are required on pull requests, not on the schedule). Watch: Quality gates on `main`, production health, Renovate, the dashboard.

Uptime gate, before the soak ends (the probe goes quiet, not red, if any part is missing):

```powershell
gh variable list --repo $R | Select-String PRODUCTION_URL                     # the variable is set
gh workflow run uptime-probe.yml --repo $R --ref main                          # then watch it: it must finish green
gh run list --repo $R --workflow uptime-probe.yml --event schedule --limit 1 --json conclusion,createdAt   # success, under 2 hours old, not skipped
```

## 6. Delete master and retire the integration branch (separate owner go)

Removing `master` is separately authorized by the owner; nothing before this section authorizes it.

1. Gate. All of these must hold; the first two are the backstop for checklist item 15, because the preflight cannot see Actions history of a future schedule:

   ```powershell
   gh run list --repo $R --workflow cloudflare-token-check.yml --event schedule --branch main --status success --limit 1   # must list a run; the owner confirms it
   gh pr list --repo $R --state open --base master                      # must be empty
   gh pr list --repo $R --state open --base feature/metro-rebuild        # must be empty (or deliberately closed)
   ```

   Then prove the backup is still the live `master`, not a stale copy (the recorded SHA is the one from step 0.2 and the ticket):

   ```powershell
   git fetch origin --prune
   $live = (git ls-remote origin refs/heads/master).Split("`t")[0]
   $bundled = ((git bundle list-heads master-final.bundle) | Where-Object { $_ -match 'refs/remotes/origin/master$' }).Split(' ')[0]
   git bundle verify master-final.bundle
   Get-FileHash master-final.bundle -Algorithm SHA256   # equals the hash recorded in step 0.2
   mise exec -- bun run cutover:preflight -- --repo $R --tag $TAG --master-sha $RECORDED
   ```

   Read only the `master-sha` line of that report: it fails if the live head moved. Other lines are pre-cutover checks and fail by design now (`default-branch`, `main-fast-forward` because `main` is ahead, `release-tag-free` because the tag exists).

2. Delete `master`, only if all three SHAs agree. Run the guard first, in the same session as step 1; if it throws, stop here, with `master` and its ruleset untouched:

   ```powershell
   if ($live -ne $RECORDED -or $bundled -ne $RECORDED) { throw "master moved or the bundle is stale: live=$live bundled=$bundled recorded=$RECORDED" }
   ```

   Only after the guard passes, in Settings, Rules, delete ruleset 29558729 (its `deletion` rule blocks removing `master`; a ruleset change is owner-only). The default is `main`, so GitHub then allows deleting the branch:

   ```powershell
   gh api -X DELETE repos/$R/git/refs/heads/master
   ```

   If this deletion fails, `master` is live without its ruleset: recreate the ruleset as in Stage B before anything else.

3. Retire `feature/metro-rebuild`: retarget any pull request, then in Settings, Rules, delete ruleset 26426527 (its `deletion` rule blocks removing the branch; a ruleset change is owner-only), remove the `feature/metro-rebuild` (and `master`) branch policies from the `github-pages` environment (and delete the unused `release` environment if it still exists), then:

   ```powershell
   gh api -X DELETE repos/$R/git/refs/heads/feature/metro-rebuild
   ```

   After this step the rollback to the master arrangement is not supported (see Stage C).

4. Update the docs in one reviewed pull request to `main`. The exact edit that keeps `branches:check` meaningful: in [workflow](../agents/workflow.md) replace the whole "Integration exception" section with one paragraph that starts "Owner requires ticket PRs target `main`." (the gate reads the phrase `ticket PRs target` followed by a backticked branch, and `CONTRIBUTING.md` and `tracker.md` keep theirs); change the base branch named in `CONTRIBUTING.md` and `tracker.md` to `main`; reword the integration-branch sentences in [development](../development.md) and [maintenance](../agents/maintenance.md) (their transition text is already a pointer to this runbook); remove `feature/metro-rebuild` from the `quality.yml` and `codeql.yml` push triggers and their comments; keep `branches:check` green. Tell collaborators to run `git fetch origin --prune` and `git remote set-head origin -a`.

## Rollback by stage

The rollback owner is the repository owner. The deployment rollback is `wrangler rollback` on the production Worker only (METRO-57 procedure). `main` is never rewritten; fix forward by a reviewed pull request. A faulty version number is never reused; if the faulty release was published, delete it and its tag (`gh release delete $TAG --repo $R --cleanup-tag --yes`) and release the next number. The preflight reported immutable releases off on 2026-11-04; if that changes, a published tag cannot be deleted.

**Stage A, after step 3 and before step 6.2 (`master` and `feature/metro-rebuild` both exist).** Full rollback:

```powershell
gh api -X PATCH repos/$R -f default_branch=master
gh pr edit <number> --repo $R --base feature/metro-rebuild      # for each pull request retargeted in step 3
```

Scheduled and dispatch workflows stop being available from the default branch again; the Pages site, if already unpublished, stays unpublished.

**Stage B, after step 6.2 and before step 6.3 (`master` deleted, `feature/metro-rebuild` still exists).** First recreate `master`, then run Stage A:

```powershell
gh api repos/$R/git/refs -f ref=refs/heads/master -f sha=$RECORDED
```

If GitHub no longer has the commit (retention of unreferenced commits is Unverified), restore from the bundle:

```powershell
git init restored
git -C restored fetch ../master-final.bundle refs/remotes/origin/master:refs/heads/master
git -C restored push https://github.com/$R.git refs/heads/master:refs/heads/master
```

Once `master` is back, recreate its ruleset: `gh api -X POST repos/$R/rulesets --input ruleset-29558729.json` (saved in part 1 step 0.3; edit it down to the writable fields first, as in Stage C).

**Stage C, after step 6.3 (`feature/metro-rebuild` and its ruleset deleted).** Rolling back to the master and integration-branch arrangement is not supported. Fix forward on `main`. If the owner nevertheless decides to restore the arrangement, it is best effort and untested: recreate `master` as in Stage B, recreate the branch and its ruleset, then run Stage A:

```powershell
gh api repos/$R/git/refs -f ref=refs/heads/feature/metro-rebuild -f sha=<MAIN_SHA>
gh api -X POST repos/$R/rulesets --input ruleset-26426527.json   # edit the saved file down to the writable fields first (name, target, enforcement, conditions, rules, bypass_actors)
```
