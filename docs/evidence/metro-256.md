# METRO-256 evidence: the Reviewer record check run landed in a suite the ruleset ignores

Date: 2026-12-15. Ticket: `metro-station-finder/planning#256`. Base revision: `673773a`. Every check below used read-only `gh api` calls. Corrected under `planning#257`: the commands section and the labels of the API observations.

## Cause

Web-verified, read on 2026-12-15 in the GitHub Docs page [Troubleshooting required status checks](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks):

- "GitHub Actions creates a separate check suite for each workflow run, and you can't choose a check suite". "A check run created this way can be added to any existing GitHub Actions check suite on the commit".
- "required status checks only evaluate the latest check suite for each workflow". Such a run "can still appear as successful when you list check runs for the commit with the REST API."
- "We recommend that you don't use the `GITHUB_TOKEN` to create check runs manually with the API." The documented workarounds are a commit status, a GitHub App token, or a dedicated job.

Web-verified, read on 2026-12-15:

- The [Create a check run](https://docs.github.com/en/rest/checks/runs#create-a-check-run) endpoint takes no check suite.
- The [commit statuses](https://docs.github.com/en/rest/commits/statuses) API returns statuses newest first. It allows "1000 statuses per sha and context".
- Each `Reviewer record` run posts two statuses, so one head commit holds about 500 runs.

## Observation

Live GitHub API reads on 2026-12-15, on 12 head commits (not a repository read): the API-created `Reviewer record` run always landed in the oldest GitHub Actions suite on its commit. Unverified: GitHub does not document this as a rule.

| PR                     | Head                                       | Oldest Actions suite                    | Outcome |
| ---------------------- | ------------------------------------------ | --------------------------------------- | ------- |
| #232                   | `65b6879`                                  | `create` (Tracker start) `133133944318` | stuck   |
| #244                   | `fbfd33d`                                  | `create` (Tracker start) `133436234417` | stuck   |
| #254                   | `29ee2b3`                                  | `create` (Tracker start) `133578330691` | stuck   |
| #256                   | `35a7d6b`                                  | `create` (Tracker start) `133628510345` | stuck   |
| #232, #244, #254, #256 | `bc93a26`, `2cc816b`, `d4399ce`, `ef2bf3a` | a `pull_request` suite                  | merged  |
| #250, #252, #253, #255 | `84d3bce`, `0da38d2`, `4475086`, `620f484` | a `pull_request` suite                  | merged  |

- The first row of merged heads came after `gh pr update-branch`, which made a new head commit.
- For `35a7d6b`, the commit's GraphQL `statusCheckRollup` lists 29 check runs from the `pull_request` suites and none from suite `133628510345`.
- Unverified: why the rollup leaves out that `create` suite.

## Commands

All read-only, with `R=tashfiqul-islam/metro-station-finder` and `SHA` the full head commit:

- Actions suites, oldest first: `gh api "repos/$R/commits/$SHA/check-suites?app_id=15368&per_page=100" --jq '.check_suites | sort_by(.created_at) | .[] | [.id, .head_branch, .created_at] | @tsv'`
- The suite of the `Reviewer record` run: `gh api "repos/$R/commits/$SHA/check-runs?check_name=Reviewer%20record" --jq '.check_runs[] | [.id, .check_suite.id, .conclusion] | @tsv'`
- The rollup: `gh api graphql -f sha=$SHA -f query='query($sha:GitObjectID!){repository(owner:"tashfiqul-islam",name:"metro-station-finder"){object(oid:$sha){... on Commit{statusCheckRollup{contexts(first:100){nodes{__typename ... on CheckRun{name checkSuite{databaseId}}}}}}}}}'`

The 2026-12-15 session did not record its exact command lines. These commands were re-run on 2026-12-15 under `planning#257` for `35a7d6b` and `ef2bf3a`. They gave the same suites as the table. The rollup of `35a7d6b` then listed 30 check runs, none from suite `133628510345`; the count of 29 above was read earlier the same day.

## Fix

- `Reviewer record` is now a commit status (PR #257). It belongs to no suite.
- `finish` posts only while the newest status for the context carries its own run URL. So a re-run of an older run cannot overwrite a newer result.
