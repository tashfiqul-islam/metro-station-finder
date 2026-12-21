# Default-branch cutover runbook, part 1: prepare, freeze, switch (master to main, v1.0.0)

Status: steps 0 to 3, without 3.5 and 3.6, were run for the switch on 2026-12-15 (see the [cutover runbook](cutover-runbook.md) index); 3.5 and 3.6 wait for the v1.0.0 release. planning#285 removed the preflight checks that only made sense before the switch (`master-sha`, `main-fast-forward`, `commits-verified` and the integration branch); preflight lines named in steps 0 to 2 describe the tool as it was then. Step 6 was retired from the runbook on 2026-12-16; the mentions of steps 6 and 6.2 to 6.4 below record what was done in the switch. The decision, preconditions and sources are in [ADR-0008](../adr/0008-default-branch-switch.md); naming and notes rules are in the [version and tag policy](../agents/workflow.md#releases). Every command below is text for the repository owner to run after saying go; an agent runs only the read-only preflight. Commands are PowerShell or Git Bash; `$R` is the repository.

```powershell
$R = "tashfiqul-islam/metro-station-finder"
$TAG = "v1.0.0"
```

Stop at the first unexpected output. Never force-push, never move a tag, never skip a step to save time.

## 0. Prepare (days before)

1. Read-only preflight. It writes nothing and prints PASS, FAIL, INFO or MANUAL; a pass is not authorization. Re-run it after the pull request to `main` exists (step 2), because the `Quality gates` run of that pull request is attached to the head commit.

   ```powershell
   mise exec -- bun run cutover:preflight -- --repo $R --tag $TAG
   ```

2. Offline backup of the legacy history (the only copy of the commits after `v0.0.2`). Store the file outside the repository and outside the cloud copy of the project, and keep a second copy on a different medium.

   ```powershell
   git fetch origin --tags --prune
   $RECORDED = git rev-parse origin/master      # record this SHA in the release ticket (2026-11-04: af903d7a2c1bf08165cfcf4a00ca0c0d73eedead)
   git bundle create master-final.bundle origin/master
   git bundle verify master-final.bundle
   git bundle list-heads master-final.bundle    # the SHA on the origin/master line must equal $RECORDED
   Get-FileHash master-final.bundle -Algorithm SHA256   # record the hash in the release ticket
   ```

3. Save the two rulesets that steps 6.2 (`master`, 29558729) and 6.3 (`feature/metro-rebuild`, 26426527) delete, so they can be recreated:

   ```powershell
   gh api repos/$R/rulesets/26426527 > ruleset-26426527.json
   gh api repos/$R/rulesets/29558729 > ruleset-29558729.json   # master's ruleset, deleted in step 6.2
   ```

4. Done; superseded by the [ADR-0008 amendment of 2026-12-15](../adr/0008-default-branch-switch.md#decision) (early switch, `master` deleted in the same window with no soak, rollback owner the repository owner, window the switch itself). The original text: owner decisions before the window (delegated and recorded 2026-11-04): the legacy Pages site is unpublished at cutover after production is live; soak 24 hours to 14 days; the offline bundle is accepted as the only copy of the later `master` history. Still to name: the rollback owner and the time window.
5. No dress rehearsal before the switch. Releases are GitHub-native and need no workflow ([ADR-0027](../adr/0027-github-native-releases.md)), so the only rehearsal is the optional step 3.6, after the switch, and it never uses a `v1.0.0-rc.N` tag.
6. Done: the planning#282 prep pull request merged before the switch, and its step 6.4 follow-up to `main` removed the retired branch from the workflow triggers and the manual-run allow-list. Superseded where they differ by the [ADR-0008 amendment of 2026-12-15](../adr/0008-default-branch-switch.md#decision). The original text: cutover-prep pull request to `feature/metro-rebuild` (its own ticket; ADR-0008 item 8). It must pass `bun run check` (including `branches:check`) and have a recorded independent review. It keeps a push trigger for `feature/metro-rebuild` in `quality.yml` until step 6.3 (a comment in the file and `scripts/release/cutover-plan.test.ts` say so). Step 6.3 retires the branch; the step 6.4 pull request then removes the trigger and flips the docs. The window between 6.3 and 6.4 leaves a trigger for a deleted branch, which is harmless. The prep pull request also:
   - names `feature/metro-rebuild` as the current base branch in CONTRIBUTING.md, workflow.md and tracker.md and points each at step 6.4, which flips all three at once (`branches:check` keeps them in agreement);
   - lists in the step 6.4 pull request the deletion of `docs/agents/current-phase.md` and the links to it (in `AGENTS.md`), because that file holds only text that is true before the switch;
   - leaves `.github/renovate.json5` without `baseBranchPatterns` (formerly `baseBranches`; Web-verified in the Renovate docs, 2026-11-05). Renovate reads its config from the default branch only and, with no option set, processes only the default branch, so there is no Renovate edit at the flip: the file arrives on `main` with step 2 and Renovate targets `main` once step 3 makes it the default. A test fails if the option comes back. If a base branch is ever pinned again, `"$default"` denotes the default branch.

## 1. Freeze

Announce a freeze: no other pull request merges until step 6. Confirm:

```powershell
gh pr list --repo $R --state open --json number,baseRefName,headRefName
gh run list --repo $R --branch feature/metro-rebuild --limit 5
```

## 2. Bring the rebuild into main

The pull request is required by the `main` ruleset (pull_request, signed commits, the required checks in [quality gates](../agents/quality-gates.md), branch up to date). Use a merge commit, not squash or rebase: `main` is an ancestor, so a merge commit keeps the reviewed commits and their signatures.

```powershell
gh pr create --repo $R --base main --head feature/metro-rebuild --title "chore(release): bring the rebuild to main for v1.0.0" --body-file cutover-pr.md
mise exec -- bun run cutover:preflight -- --repo $R --tag $TAG   # now quality-gates-green and commits-verified must pass
gh pr checks <number> --repo $R --watch
gh pr merge <number> --repo $R --merge
git fetch origin
git diff --stat origin/main origin/feature/metro-rebuild   # must print nothing: identical trees
git rev-parse origin/main                                   # MAIN_SHA, record it
```

`cutover-pr.md` follows [the pull request template](../../.github/pull_request_template.md) and needs an approving review record (the cutover-prep review, posted with `bun run review:post`) because the diff contains code. GitHub signs its own merge commits; that this satisfies `required_signatures` on `main` specifically is Unverified (it works on `feature/metro-rebuild`, Repo-verified by earlier ticket merges). The preflight lists every commit in the range that GitHub does not mark verified.

## 3. Switch the default

```powershell
gh api -X PATCH repos/$R -f default_branch=main
gh repo view $R --json defaultBranchRef --jq .defaultBranchRef.name   # main
```

Then, in order:

1. Retarget every open pull request (GitHub documents automatic retargeting only for renames):

   ```powershell
   gh pr list --repo $R --state open --base master --json number
   gh pr edit <number> --repo $R --base main
   gh pr list --repo $R --state open --base master    # must be empty
   ```

2. Prove the default-branch-only triggers. The weekly schedule is now live; run the check by hand once:

   ```powershell
   gh workflow list --repo $R
   gh workflow run cloudflare-token-check.yml --repo $R --ref main
   gh run list --repo $R --workflow cloudflare-token-check.yml --limit 1
   ```

   Two more schedules go live from this switch (METRO-175): the weekly `dependency-audit.yml` (`bun run scan:dependencies`, Mondays 05:43 UTC) and the weekly CodeQL run of `codeql.yml` (Tuesdays 04:29 UTC). Run the audit by hand once and read the newest CodeQL run on `main` (the push run of the merge is enough; the first schedule is the soak check):

   ```powershell
   gh workflow run dependency-audit.yml --repo $R --ref main
   gh run list --repo $R --workflow dependency-audit.yml --limit 1
   gh run list --repo $R --workflow codeql.yml --branch main --limit 2
   ```

   The uptime probe schedule (`uptime-probe.yml`, every 30 minutes) is live from this switch too. Until the `PRODUCTION_URL` variable exists (deploy runbook section 5, before step 4.1) every scheduled run is Skipped and nothing watches production; this is expected, see the [uptime runbook](uptime-runbook.md). The gate is in the Soak section.

3. Renovate onboarding (Unverified today whether the app is installed): confirm the Dependency Dashboard issue appears and that a first pull request targets `main`, with no onboarding pull request left open against `master`:

   ```powershell
   gh issue list --repo $R --state open --search "Dependency Dashboard in:title"
   gh pr list --repo $R --state open --author "app/renovate" --json number,baseRefName,title
   ```

4. Dependabot alerts and CodeQL (METRO-175, METRO-184). Dependabot alerts follow the default branch, and the manifest of `github:settings` enforces them. Its code scanning analysis item reads the newest CodeQL analysis on the default branch (the integration branch while the default is still `master`), so wait for a completed `codeql.yml` run on `main` before running `github:settings` (step 2 shows it); no code edit is needed. Enable alerts, then check the HTTP status (204) and the manifest; the check fails until alerts are on:

   ```powershell
   gh api -X PUT repos/$R/vulnerability-alerts
   gh api -i repos/$R/vulnerability-alerts   # HTTP/2.0 204
   mise exec -- bun run github:settings -- check $R   # no FAIL for vulnerability alerts, code scanning default setup or code scanning analysis
   ```

   Then open the Security tab: Dependabot alerts list findings for `main`, and Code scanning lists CodeQL results (or none) for `main`. Dependabot security updates stay optional (`INFO`).

5. Unpublish the legacy Pages site only after step 4.2 (production live) succeeded:

   ```powershell
   gh api -X DELETE repos/$R/pages
   ```

6. Optional rehearsal of tag, draft and publish, only when the preflight line `immutable-releases` says PASS (off), because the throwaway tag must be deletable:

   ```powershell
   git tag -s v0.0.0-cutover-test <MAIN_SHA> -m "Cutover rehearsal"
   git push origin v0.0.0-cutover-test
   gh release create v0.0.0-cutover-test --repo $R --verify-tag --draft --prerelease --generate-notes --notes-start-tag v0.0.2
   gh release edit v0.0.0-cutover-test --repo $R --draft=false --prerelease
   ```

   The tag is not a stable tag, so `production-deploy` must not deploy it: its guard refuses it; if a production approval prompt appears anyway, reject it. Check the release, its tag and the generated notes, then delete both: `gh release delete v0.0.0-cutover-test --repo $R --cleanup-tag --yes`. Skip this step if anything about it is unclear; the production release does not depend on it.
