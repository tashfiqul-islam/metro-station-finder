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

## 2. Deploy `MAIN_SHA`

Dispatch the [production deploy](deploy-runbook.md) from `main` and wait for green on exactly `MAIN_SHA`. Otherwise stop: no tag, no release.

## 3. Tag

```powershell
if ((gh api repos/$R/branches/main --jq .commit.sha) -ne $MAIN_SHA) { throw "main moved: stop, no tag" }
git fetch origin
git tag -s $TAG $MAIN_SHA -m $TAG
git push origin $TAG
gh api repos/$R/commits/$TAG --jq .sha                                             # must equal $MAIN_SHA
gh api "repos/$R/deployments?environment=production&sha=$MAIN_SHA" --jq '.[].id'   # a status must be success
```

The tag push runs the deploy again: approve it and wait for green. The freeze ends here.

## 4. Release

Create a draft from the existing tag ([ADR-0027](../adr/0027-github-native-releases.md)); `--verify-tag` stops if the tag is missing:

```powershell
gh release create $TAG --repo $R --verify-tag --draft --generate-notes --notes-start-tag v0.0.2 --title $TAG
```

Edit the draft: keep the generated list, add a `Deferred` heading naming every in-scope issue not Done. Immutable releases are on, so check the target before publishing; a published tag name can never be reused.

```powershell
gh release edit $TAG --repo $R --draft=false --latest
gh release view $TAG --repo $R --json tagName,isDraft,publishedAt
```

Move the Release field of each deferred issue to the next version. Then unpublish the legacy Pages site: `gh api -X DELETE repos/$R/pages`.

## 5. Soak

Watch for at least 24 hours: Quality gates on `main`, production health, the scheduled checks. The uptime probe stays disabled until the first production deploy; enable it now, then confirm it runs green before the soak ends ([uptime runbook](uptime-runbook.md)):

```powershell
gh workflow enable uptime-probe.yml --repo $R
gh workflow run uptime-probe.yml --repo $R --ref main
gh run list --repo $R --workflow uptime-probe.yml --event schedule --limit 1 --json conclusion,createdAt
```

## Rollback

Roll the Worker back with `wrangler rollback` ([deploy runbook](deploy-runbook.md#roll-back-by-hand)). `main` is never rewritten; fix forward. A faulty version number is never reused: delete the release and its tag (`gh release delete $TAG --repo $R --cleanup-tag --yes`) and release the next number.
