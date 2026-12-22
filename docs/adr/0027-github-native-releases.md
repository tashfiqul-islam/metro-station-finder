# ADR-0027: GitHub-native releases

- Status: Accepted
- Date: 2026-12-13
- Supersedes: ADR-0007 (deleted; in git history)

## Context

The old release flow synced each GitHub release to Plane and needed a Plane API key. Plane was retired ([ADR-0026](0026-github-tracker.md)), so that path could not draft or record v1.0.0. The planning issues' Release field already says which issues a release ships.

## Decision

Releases use GitHub alone, by hand, with no release automation:

1. The owner chooses the version and does every release write. Agents and automation never choose a version, create, move or delete a tag, or create, edit or publish a release.
2. Scope: the planning issues whose Release field equals the tag. Each is Done or is named under a `Deferred` heading in the notes.
3. Tag first: the owner pushes a signed annotated tag on a `main` commit that passed `Quality gates`. The push runs `production-deploy.yml`, which deploys and smokes that commit through the approval-gated `production` environment.
4. After that deploy succeeds, the owner drafts: `gh release create <tag> --verify-tag --draft --generate-notes --notes-start-tag <previous release tag> --title <tag>`. `--verify-tag` means a release can never create or move a tag.
5. The owner edits the generated notes (tickets and the `Deferred` heading), then publishes with `gh release edit <tag> --draft=false --latest` (a prerelease uses `--prerelease`). The published GitHub release is the canonical record.
6. No `.github/release.yml` while every pull request has one author and almost none carry a label.
7. The deploy guard (`checkDeployRequest` in `scripts/release/production.ts`) deploys only stable `vX.Y.Z` tags.

## Consequences

- No credential and no workflow touch releases; the production deploy is the only release-time workflow.
- Tagging is the step that ships: tag only a commit whose production run you are ready to approve.
- A release is published only after its tag deployed, so nothing reconciles state afterwards. Immutable releases would fit this order.
- Notes are not checked against the tracker; a mismatch is caught by reviewing the draft.
- Revisit `.github/release.yml` when bot or labelled pull requests start merging.

Enforced by: `scripts/release/production-workflow.test.ts` (the tag deploy has only the `deploy` job), `scripts/ci/ci-hardening.test.ts`, `scripts/release/production.test.ts`. Who writes releases is review only.
