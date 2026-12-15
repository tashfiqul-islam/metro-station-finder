# ADR-0038: Right-size the pull request workflow for one maintainer

- Status: Accepted
- Date: 2026-12-16
- Ticket and specification: metro-station-finder/planning#286, no separate specification (the ticket is the scope)

## Context

An audit scored Workflow 6 and Solo sustainability 5. The project has one maintainer, and the process had grown past
what one person needs:

- The docs contradicted each other. [workflow.md](../agents/workflow.md) said to open a pull request with a pending
  Reviewer section, while the [pull request template](../../.github/pull_request_template.md) said `pending` fails the
  check. A PR opened from the template with `pending` under `## Reviewer` hit the placeholder rule in
  `scripts/ci/reviewer-record.ts` and showed a red failure. The coordinator counted 22 `Reviewer record` failures in
  the last 200 runs, mostly that placeholder error.
- Tests-only pull requests needed an independent record (Tier B), although they change no shipped code and the
  hosted `Quality gates` run them.
- [tracker.md](../agents/tracker.md), the [ticket template](../templates/ticket.md) and
  `scripts/windows/verify-metro-preparation.ps1` required Initiative, Module, Release and a milestone on every ticket.
  Nothing downstream reads them except the release scope, which reads the Release field.
- Two tracker workflows (`tracker-start.yml`, `tracker-sync.yml`) repeat the same install and token steps.

The required check `Reviewer record` is a commit status posted by `.github/workflows/reviewer-record.yml`
([evidence](../evidence/metro-256.md)). Its `finish` job already maps an evaluator decision of `pending` to the commit
status state `pending`. The `main` ruleset (26467450, read with `gh api` on 2026-12-16) requires `Reviewer record`
from GitHub Actions (integration 15368), strict, with no bypass actors.

## Decision

We will make six changes and no new gate.

1. **Pending is pending, not red.** A Tier B or C pull request whose Reviewer section value starts with the word
   `pending` (the template's new default), or that has a `## Reviewer pending` heading, gets the evaluator decision
   `pending`. We use the commit status mechanism the workflow already has: `finish` posts state `pending`. The ruleset
   accepts only `success` for a required status, so the merge stays blocked until `bun run review:post` writes a real
   record. Any other placeholder still fails. `review:post` and `pr:body` treat a `pending` value as no record.
2. **Docs-only and tests-only pull requests need no record.** Tier A now covers markdown under `docs/` or at the root,
   `e2e/` (specs and fixtures), `apps/web/test-support/`, and `*.test.ts(x)` under `apps/` or `packages/`. Tier A
   passes whatever the body says, with no lookup. Tier B is now only a dependency bump (`bun.lock` with version-only
   `package.json` changes), with any Tier A paths. App code, workflows, CI and gate scripts (including their tests under
   `scripts/`), configuration, `.claude/`, `AGENTS.md` and `CLAUDE.md` stay Tier C.
3. **Tracker fields and milestones are optional.** The docs and the ticket template no longer require them, and the
   preparation verifier no longer fails on an empty `module`, `milestone` or `release`. A pull request still names its
   ticket on the Ticket line.
4. **Both tracker workflows stay.** Merging them needs one workflow triggered by `create` and `pull_request`. The bot
   and fork rule in `scripts/ci/workflow-policy.ts` (`botExclusionViolations`) requires every credentialed job in a
   pull request workflow to AND `github.event_name == 'pull_request'` when the workflow has other triggers, so the
   `create` job could not hold the App token without weakening that security check. The two files also check out
   different commits on purpose: the new branch tip for `create`, the base commit for pull requests.
5. **Renovate pull requests carry the template sections.** Renovate opens pull requests without the template, so
   `review:post` refused PR #307 ("no Reviewer section") until the coordinator edited the body by hand. We set
   `prFooter` in `.github/renovate.json5` to the sections the check and the tracker read: Ticket
   `metro-station-finder/planning#289` with `Closes ticket: no`, Checks run, Checks not run, a Reviewer section of
   `pending` and a closing Review disposition heading. Renovate renders the footer last, so `review:post` rewrites the
   Reviewer section without touching Renovate's own body (Context7-verified: `prFooter` is "placed last in the PR
   body", supports templating, and `prBodyTemplate` ends with `{{{footer}}}`). We rejected the alternative, a
   no-record tier for `renovate[bot]` dependency-only pull requests: it needs the author in the evaluator, removes the
   review of new third-party code, and still leaves Action bumps needing a body edit. Dependency bumps stay Tier B
   (`Verdict: approve`). **An Action SHA bump changes a file under `.github/workflows/`, so it stays Tier C**: the new
   pinned commit runs in CI with that job's token and secrets, and the reviewer reads the upstream diff.
6. **A clean review is expressible.** A Tier C record's Dispositions section accepts the exact line
   `None: no findings.` (optional final period, list marker or emphasis). A bare `None`, `None.` and a `None:` label
   followed by anything else (for example `None: TBD`) are still placeholders.

## Consequences

- New pull requests show `Reviewer record` as pending, not failed, until the record is posted. The merge is still
  blocked: the ruleset requires the status to be `success`.
- A tests-only or docs-only pull request merges on green required checks. A test change can now weaken an assertion
  or a lab threshold in `e2e/` (for example `e2e/web-vitals-lab.e2e.ts`) without an independent review; the owner's
  merge is the only review. Revisit if that happens.
- The release scope reads the Release field, which is now optional. The owner sets it on the issues a release covers.
- The planning repository's issue forms are outside this repository; if they mark fields required, change them there.
- Renovate pull requests need no hand edit before `review:post`. The footer replaces the hosted app's default footer
  (a link to the job log). Whether Renovate rewrites a body a person or `review:post` has edited is not stated in its
  docs (Unverified); PR #307 kept its hand-edited body for about 20 hours of Renovate runs (Repo-verified with the
  GraphQL edit history on 2026-12-16). If Renovate ever overwrites a posted record, the check goes back to pending
  (never to success), so the failure mode is a blocked merge, not an unreviewed one.

## Alternatives considered

- A check run with `in_progress` or `neutral`. Rejected: a check run created with `GITHUB_TOKEN` lands in another
  suite and a required check ignores it (planning#256), and a `neutral` conclusion counts as passing.
- Keep tests in Tier B with a short record. Rejected: the coordinator ruled that tests-only changes merge on green
  checks, which removes the most frequent record for the least risk.
- Merge the tracker workflows and relax `botExclusionViolations` for `create`. Rejected: it weakens a security check
  to save about 40 lines of YAML.

## Confirmation

- `scripts/ci/reviewer-record.test.ts`: Tier A passes for docs and tests whatever the body says; a `pending` value or
  heading is pending for Tier B and C; a dependency bump stays Tier B; any other path is Tier C.
- `scripts/ci/reviewer-record.test.ts`: `None: no findings.` passes as a clean review; a bare `None` or a `None:`
  placeholder fails.
- `scripts/ci/post-review.test.ts`: a `pending` template body is not a record of its own.
- `scripts/policy/renovate-config.test.ts`: the Renovate footer gives a body with the planning#289 Ticket line, one
  pending Reviewer section, and a rewrite that changes only that section.
- `scripts/ci/reviewer-record-workflow.test.ts`: the `finish` job posts `pending` for a pending decision.
- Tracker fields and milestones: None (policy).
