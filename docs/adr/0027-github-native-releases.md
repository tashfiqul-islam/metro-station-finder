# ADR-0027: GitHub-native releases

- Status: Accepted
- Date: 2026-12-13
- Ticket and specification: metro-station-finder/planning#172, none (CTO decision of 2026-12-13, decision record)

## Context

[ADR-0007](0007-release-sync.md) made GitHub canonical for releases and synced each release to Plane through `release-sync.yml`; `release-draft.yml` drafted a GitHub release from a Plane release log, and `production-deploy.yml` dispatched `release-sync` after a tag deploy. Both release workflows needed `PLANE_API_KEY` from the approval-gated environment `release`. Plane was retired on 2026-11-11 ([ADR-0026](0026-github-tracker.md)): it is read-only and nobody pays for it, so v1.0.0 could not be drafted or recorded on that path. Tickets now live in `metro-station-finder/planning`, and the org issue field Release (value `v1.0.0`) already says which issues a release is meant to ship.

Facts the decision rests on:

- `gh` 2.103.3, the installed version (Repo-verified with `gh release create --help`): `--verify-tag` aborts "in case the git tag doesn't already exist in the remote repository"; `--generate-notes` generates title and notes through the GitHub Release Notes API, and notes given with `--notes` are prepended; `--notes-start-tag` names the tag the notes start from; `--draft` saves without publishing; `--target` is used only when the command creates the tag; without a tag and without `--verify-tag` it creates one from the default branch. `gh release edit --draft=false` publishes a draft.
- Generated release notes list the merged pull requests, the contributors and a full-changelog link; `.github/release.yml` is optional and only groups pull requests by label into categories or excludes labels and authors (Web-verified, [automatically generated release notes](https://docs.github.com/en/repositories/releasing-projects-on-github/automatically-generated-release-notes), read 2026-12-13). The REST parameter `previous_tag_name` is "the name of the previous tag to use as the starting point" (Web-verified, [releases REST API](https://docs.github.com/en/rest/releases/releases#generate-release-notes-content-for-a-release)).
- Immutable releases lock the tag and assets when a release is published, not while it is a draft; title and notes stay editable; a published release can be deleted, but its tag name cannot be reused (Web-verified, [immutable releases](https://docs.github.com/en/code-security/supply-chain-security/understanding-your-software-supply-chain/immutable-releases), read 2026-12-13). The setting is off (Repo-verified 2026-12-13, `GET /repos/{owner}/{repo}/immutable-releases` returned `enabled: false`) and is out of scope here (planning#72).
- Events made with the workflow `GITHUB_TOKEN` start no new workflow runs, except `workflow_dispatch` and `repository_dispatch`; a pushed tag runs `push` workflows (Web-verified, [events that trigger workflows](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows), read 2026-12-13).
- All merged pull requests in this repository (147 on 2026-12-13) are by the owner and only 2 carry a label (Repo-verified, `gh pr list --state merged --json labels,author`).

## Decision

We will release with GitHub alone, by hand, and with no release automation:

1. The owner chooses the version and does every release write; agents and automation never choose a version, create, move or delete a tag, or create, edit or publish a release.
2. Scope: the planning issues whose org field Release equals the tag are the release scope record. Each is Done or is named under the `Deferred` heading of the notes.
3. Tag first: the owner pushes a signed annotated tag on a `main` commit that passed `Quality gates`. The push runs `production-deploy.yml`, which deploys and smokes that commit through the approval-gated `production` environment.
4. Draft from the existing tag: after that deploy succeeded, the owner runs `gh release create <tag> --verify-tag --draft --generate-notes --notes-start-tag <previous release tag> --title <tag>`. `--verify-tag` means the release can never create or move a tag; `--notes-start-tag` makes the start point explicit instead of relying on GitHub's choice (for `v1.0.0` it is `v0.0.2`).
5. Notes: GitHub's generated notes plus the owner's edits on the draft (the METRO tickets and a `Deferred` heading). The owner then publishes with `gh release edit <tag> --draft=false --latest` (a prerelease uses `--prerelease` instead of `--latest`). The published GitHub release is the canonical record; nothing is copied elsewhere.
6. No `.github/release.yml`: with one author and almost no labels, categories would put everything in one bucket and an author exclusion would drop everything. Revisit when bot or labelled pull requests start merging.
7. `release-draft.yml`, `release-sync.yml`, their scripts and tests, and the `sync` job of `production-deploy.yml` are removed. The tag rule check (`validateTag`) moves to `scripts/release/cutover-preflight.ts`, its only remaining user. The `release` environment and `PLANE_API_KEY` are no longer used; removing them is an owner step.

This supersedes [ADR-0007](0007-release-sync.md) and amends [ADR-0008](0008-default-branch-switch.md) decision items 3, 8 and 9 and checklist items 4, 9 and 13, and the [ADR-0012](0012-production-deploy.md) `sync` job (dated notes in each).

## Consequences

- No credential and no workflow touch releases, so there is no release job to approve, harden or rotate a key for. The production deploy is the only release-time workflow.
- Because the tag exists before the release, a release is published only after the production deploy of the tagged commit succeeded; "released" means a published stable GitHub release, and nothing has to reconcile state afterwards.
- The tag push itself deploys, so tagging is the step that ships. Tag only a commit whose production run you are ready to approve.
- Notes are not generated from the tracker: the owner reads the Release field in the Metro project and writes the `Deferred` heading by hand. A mismatch is caught by review of the draft, not by a check.
- Immutable releases (planning#72) fit this order: the tag exists before publication and is locked at publication.

## Alternatives considered

- Keep the Plane flow on a paid plan. Rejected in ADR-0026 for cost.
- Port `release-sync` to write the Release field or a project item. Rejected: it reintroduces a credential and a reconcile loop to copy what the GitHub release and the field already say.
- Release first, tag at publish (`gh release create --target <sha> --draft`, the tag appears when the draft is published). Rejected: the release would exist before the production deploy of its tag, and whether a tag created by publishing starts `push` workflows is not documented.
- A release workflow (`workflow_dispatch`) that drafts the release with `GITHUB_TOKEN`. Rejected: it needs `contents: write`, it only saves the owner one command, and the rule is that automation never creates releases.
- `.github/release.yml` with label categories. Rejected for now, see decision 6.
- release-please, semantic-release or changesets. Rejected: they choose the version or create tags and releases, which [workflow](../agents/workflow.md#releases) forbids for automation; changesets also targets npm package publishing, and our packages stay `0.0.0`.

## Confirmation

- `scripts/policy/no-plane.test.ts`: fails when a workflow, script or tool configuration names `PLANE_`, or when the cutover runbook names Plane, `release-sync` or `release-draft`.
- `scripts/release/production-workflow.test.ts`: fails when the tag deploy workflow has any job besides `deploy`, dispatches a workflow or asks for `actions: write`.
- `scripts/release/cutover-preflight.test.ts`: the tag rule and the preflight. `scripts/release/cutover-plan.test.ts` and `scripts/gates/links.test.ts` also read the runbook.
- Who may write releases and the notes content are `None (policy)`.
