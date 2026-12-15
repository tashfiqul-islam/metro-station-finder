# METRO-175 evidence: advanced CodeQL and a weekly dependency audit

Date: 2026-12-13. Base: `287f3a87f9621dea96cda1755b5dd1be1ef45a44` (`feature/metro-rebuild`). Ticket: `metro-station-finder/planning#175`. Hosted run IDs are in the pull request, not here, because they exist only after the push.

## What changed

- `.github/workflows/codeql.yml`: CodeQL advanced setup for `javascript-typescript` and `actions`, both `build-mode: none`, on pull requests and pushes to `feature/metro-rebuild` and `main`, plus a weekly schedule. Advisory: not a job of `quality.yml`, not in `Quality gates` `needs`.
- `.github/workflows/dependency-audit.yml`: weekly and manual `bun run scan:dependencies`.
- `scripts/release/github-settings.ts`: vulnerability alerts are enforced; the code scanning item now wants default setup `not-configured`.
- Cutover runbook steps 3.2, 3.3, 3.4, the soak note and step 6.4 cover both workflows, Dependabot alerts and Renovate onboarding.

## Sources (read 2026-12-13)

- Repo-verified: `github/codeql-action` release `v4.39.6` (published 2026-12-09, not a pre-release) is the newest stable `v4` release. The tag is annotated: `gh api repos/github/codeql-action/git/ref/tags/v4.39.6` returns a tag object `ffc7fcb0bf2af26a8781c331b5da2f3c9cbe7a2e`, whose commit is `819595899d1cfe1cc8699600736abce75d59edb3` (also the answer of `repos/github/codeql-action/commits/v4.39.6`). The `v3` releases are the previous major line (a `v3.39.6` was published at the same time); `v4` is what GitHub's template uses. `actions/checkout` `v7.0.1` (latest release, 2026-07-20) resolves to `3d3c42e5aac5ba805825da76410c181273ba90b1`, the pin the repository already uses.
- Web-verified, GitHub docs "Customizing your advanced setup for code scanning": language identifiers `javascript-typescript` and `actions`; `build-mode: none` appears in the documented matrix for `javascript-typescript`; scheduled runs run only when the workflow file is on the default branch; with `pull_request` the merge commit is scanned.
- Repo-verified, `github/codeql-action` `init/action.yml` at `v4.39.6`: `build-mode: none` is "available for all interpreted languages and some compiled languages". Repo-verified, `actions/starter-workflows` `code-scanning/codeql.yml`: GitHub's own template lists `actions` and `javascript-typescript` in its matrix, and comments `security-events: write` as required for all workflows, `packages: read` for private CodeQL packs, and `actions: read` and `contents: read` "only required for workflows in private repositories".
- Unverified: that the docs page itself states `build-mode: none` for the `actions` language (the page fetched did not say so); the first hosted run is the proof, see the pull request.

## Decisions

- Permissions · `contents: read` and `security-events: write` on the job, `permissions: {}` for the workflow · the repository is public (`gh repo view`: `isPrivate: false`), so `actions: read` and `packages: read` are not needed · if wrong, the upload step fails visibly with a 403.
- Not GitHub's template · it targets `$default-branch` (`master` today) and `$protected-branches`, uses `ubuntu-latest`, floating tags and no checkout hardening · this workflow names `feature/metro-rebuild` and `main`, pins by full SHA, uses `ubuntu-24.04` and `persist-credentials: false`.
- No cache, no mise, no bootstrap in CodeQL · with `build-mode: none` nothing in the repository is built or run, so there is no install step to speed up and no cache to poison.
- Concurrency · the same shape as `quality.yml` (METRO-59): only pull requests cancel superseded runs, each integration push keeps its own run.
- The weekly audit is a separate workflow, not a `schedule` trigger in `quality.yml`: the `Quality gates` aggregate must not run (and fail) on a clock. It uses mise with its default cache because the job holds no credential (METRO-97 rule `uncredentialedMiseCacheViolations`).
- The manifest check for code scanning flips from `configured` to `not-configured`: the owner switched default setup off on 2026-12-13, and default setup plus a CodeQL workflow conflict. Before this change the manifest failed on the live repository. The check reads only the default-setup state; it cannot prove that the workflow uploads results.
- Vulnerability alerts are enforced now, not only after cutover: alerts are a repository setting that does not depend on the default branch being `main`; the runbook lists the enabling command in the cutover steps and the owner may run it earlier. Until then `bun run github:settings` fails on that line, by design.

## Live state before the change (read-only `gh api`, 2026-12-13)

- `GET /repos/{r}/code-scanning/default-setup`: `state: not-configured`.
- `GET /repos/{r}/vulnerability-alerts`: HTTP 404 (`Vulnerability alerts are disabled.`).
- `GET /repos/{r}/automated-security-fixes`: `enabled: false`.
- `bun run github:settings` on the base: `FAIL` code scanning default setup, `FAIL` immutable releases (an owner decision, unrelated), the rest `PASS` or `INFO`.
