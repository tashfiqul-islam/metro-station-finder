# ADR-0027: GitHub-native releases

- Status: Accepted
- Date: 2026-12-13

## Context

A release is rare and one person makes it. Automation would need a credential that can write tags and releases, which is more risk than the work it saves.

## Decision

1. The owner chooses the version and does every release write. Agents and automation never choose a version, create, move or delete a tag, or create, edit or publish a release.
2. The scope is the planning issues whose Release field equals the tag. Work that did not make it is named in the notes in plain words, under `Deferred`.
3. Tag first: a signed, annotated tag on a `main` commit that passed `Quality gates`. The push starts the production deploy ([ADR-0012](0012-production-deploy.md)).
4. Only after that deploy succeeds, draft the release from the existing tag with `--verify-tag`, so a release can never create or move a tag. Then publish it.
5. The notes are written by hand. The published GitHub release is the record.

The steps are in the [deploy runbook](../runbooks/deploy-runbook.md#release).

## Consequences

- No workflow or credential touches releases.
- Pushing the tag is the step that ships, so tag only a commit you are ready to approve.
- Nothing checks the notes against the tracker; read the draft before publishing.

Enforced by: `scripts/release/production-workflow.test.ts`, `scripts/release/production.test.ts` and `scripts/ci/ci-hardening.test.ts`. Who writes releases is review only.
