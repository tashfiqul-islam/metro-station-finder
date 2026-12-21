# ADR-0038: Right-size the pull request workflow for one maintainer

- Status: Accepted; the tiers, placeholder rules and body record are superseded by planning#322 (one record
  format, docs-only, editor-only and Renovate pull requests exempt; see [workflow](../agents/workflow.md#independent-review))
- Date: 2026-12-16
- Ticket and specification: metro-station-finder/planning#286, no separate specification (the ticket is the scope)

## Context

An audit scored Workflow 6 and Solo sustainability 5. The project has one maintainer, and the process had grown past
what one person needs:

- The docs contradicted each other. [workflow.md](../agents/workflow.md) said to open a pull request with a pending
  Reviewer section, while the [pull request template](../../.github/pull_request_template.md) said `pending` fails the
  check. A PR opened from the template with `pending` under `## Reviewer` hit the placeholder rule in
  `scripts/ci/reviewer-record.ts` and showed a red failure. Re-counted on 2026-12-16:
  `gh run list --workflow reviewer-record.yml -L 200 --json conclusion,databaseId` lists 200 runs (created
  2026-12-15 08:40 to 20:53 UTC), 69 of them failed; `gh run view <id> --log-failed` gives the reason for 60: 43
  placeholder, 10 missing or empty section, 3 no link, 3 commits after the reviewed commit, 1 not an ancestor. The other 9 logs matched no known reason. An earlier count of 22 failures had no recorded query; this count replaces it.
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

We will make seven changes and no new gate.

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
   Amended 2026-12-22 (planning#320): both tracker workflows and the PowerShell preparation checks were deleted;
   Status moves by hand ([tracker](../agents/tracker.md)).
5. **Renovate pull requests carry the template sections, and their record lives in a comment.** Renovate opens pull
   requests without the template, so `review:post` refused PR #307 ("no Reviewer section") until the coordinator
   edited the body by hand. We set `prFooter` in `.github/renovate.json5` to the sections the tracker and the check
   read: Ticket `metro-station-finder/planning#289` with `Closes ticket: no`, Checks run, Checks not run, a Reviewer
   section of `pending` and a closing Review disposition heading (Context7-verified: `prFooter` is "placed last in the
   PR body"). planning#289 is the standing ticket for Renovate dependency updates: it stays open on purpose, and the
   bot-author skip in `tracker-sync.yml` leaves its Status alone.
   Renovate rewrites its body on later runs (observed on PR #307: the hand-added sections were gone at the next run
   and the check went red), so a record held in the body does not survive. For a pull request whose author login in
   the event payload is exactly `renovate[bot]` and whose every changed path is one Renovate manages (`bun.lock`, a
   `package.json`, `mise.toml`, `mise.lock`, `hk.pkl`, `.github/workflows/*.yml`), the check also reads the newest
   three issue comments by the repository owner (the account `review:post` runs as) that hold a `Reviewed-head:` line.
   A comment passes only through the same checks as a linked record: it belongs to this pull request, its head binds
   to the head (or the head after base merges only) and it has the tier's shape. The lookup uses the existing
   read-only token. Body text never selects this path; a human pull request with a `pending` body stays pending
   whatever comments exist. If no comment binds, the body decides, so a rewritten body is pending. Context7 shows
   no option that keeps Renovate from rewriting a body; `stopUpdatingLabel` also stops rebases, which the strict
   ruleset needs. Dependency bumps stay Tier B (`Verdict: approve`). **An Action SHA bump changes a file under
   `.github/workflows/`, so it stays Tier C**: the new pinned commit runs in CI with that job's token and secrets,
   and the reviewer reads the upstream diff.
6. **A clean review is expressible.** A Tier C record's Dispositions section accepts the exact line
   `None: no findings.` (optional final period, list marker or emphasis). A bare `None`, `None.` and a `None:` label
   followed by anything else (for example `None: TBD`) are still placeholders. A severity label or finding id
   (`Important:`, `F1:`, `F-1:`, `#2:`, `Finding 1:`, `I1 (Important):`) is stripped before the placeholder rules run, so `Important: None: TBD` and `F1: TBD`
   fail, while `F1: fixed — reason` passes.
7. **Gate-carrying test files stay Tier C.** `GATE_TEST_FILES` in `scripts/ci/reviewer-record.ts` lists the test files
   that enforce a security, privacy, accessibility, performance or console rule for every test: `e2e/fixtures.ts`,
   `e2e/maps-stub.ts`, `e2e/keyboard.ts`, `e2e/stylesheets.ts` (helpers the gate specs import), `e2e/headers.e2e.ts`, `e2e/accessibility.e2e.ts`, `e2e/web-vitals-lab.e2e.ts`,
   `apps/web/test-support/console-guard.ts` and `apps/web/vitest.setup.ts`. Changing or deleting one is Tier C. Add a
   file to the list when it starts to gate every test or a gate file imports it. `scripts/policy/ui-docs.test.ts` fails if an e2e spec takes `test` from `@playwright/test` instead of `./fixtures`, which would skip the auto guard.

## Consequences

- New pull requests show `Reviewer record` as pending, not failed, until the record is posted. The merge is still
  blocked: the ruleset requires the status to be `success`.
- A tests-only or docs-only pull request merges on green required checks. A test change can now weaken an ordinary
  assertion without an independent review; the owner's merge is the only review. The gate files in decision 7 and
  the lab vitals limits (`scripts/smoke/vitals-lab.ts`, under `scripts/`) stay Tier C. Revisit if that happens.
- The release scope reads the Release field, which is now optional. The owner sets it on the issues a release covers.
- The planning repository's issue forms are outside this repository; if they mark fields required, change them there.
- Renovate pull requests need no hand edit: `review:post` posts the comment, and its body rewrite may be undone by
  Renovate without effect. The footer replaces the hosted app's default footer (a link to the job log). The
  evaluator now receives the pull request author, used only for the Renovate comment path; the tier still comes from
  the changed paths alone. Only a GitHub App can hold a `[bot]` login, and the repository owner's comments are the
  only ones read.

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
- `scripts/ci/reviewer-record.test.ts`: a label or id cannot hide a placeholder; each gate file, and its deletion, is
  Tier C; a rewritten Renovate body passes only on a bound owner comment, only for `renovate[bot]` and Renovate's
  files, and a human pull request with a `pending` body stays pending.
- `scripts/ci/reviewer-lookups.test.ts`: only owner comments with a `Reviewed-head:` line are read, newest first.
- `scripts/ci/post-review.test.ts`: a `pending` template body is not a record of its own.
- `scripts/policy/renovate-config.test.ts`: the Renovate footer gives a body with the planning#289 Ticket line, one
  pending Reviewer section, and a rewrite that changes only that section.
- `scripts/ci/reviewer-record-workflow.test.ts`: the `finish` job posts `pending` for a pending decision.
- Tracker fields and milestones: None (policy).

## Amendment 2026-12-16 (planning#293): Renovate rebases only on a conflict

The `main` ruleset requires branches to be up to date. Renovate's default `rebaseWhen: "auto"` then resolves to
`behind-base-branch` ([configuration options](https://docs.renovatebot.com/configuration-options/#rebasewhen),
[updating and rebasing](https://docs.renovatebot.com/updating-rebasing/#rebasing-out-of-date-branches);
Context7-verified on 2026-12-16), so every push to `main` made Renovate recreate its commit on the new base. Each new
head left the reviewed commit out of the pull request, and the record stopped binding although the diff was the same
(PRs #312, #313, #320, #321, #324 and #325 on 2026-12-16).

We set `rebaseWhen: "conflicted"` in `.github/renovate.json5`. Renovate now recreates its commit mainly when the branch
conflicts with `main` or a newer version is released. It also rebuilds the branch when the pull request's target
branch changes, when its config fingerprint changes (for example after a Renovate config edit on `main`), when range
strategies are mixed, and when the rebase checkbox or a Dependency Dashboard checkbox is ticked. Each rebuild moves the
head, so it needs a new review. A branch
that is only behind is brought up to date at merge time with "Update branch" (`gh pr update-branch`), the same rule as
for every pull request ([workflow](../agents/workflow.md)). That adds a base merge, to which the record still binds.

Consequences:

- The update-branch merge commit has the owner as author (committer `noreply@github.com`, which Renovate ignores on
  GitHub). Renovate counts any other commit author on the branch as an edit and then stops pushing to it
  (`isBranchModified` in `lib/util/git/index.ts`, verified on 2026-12-16 against the Renovate 44.264.1 dist installed from the `mise.toml`
  pin and the 45.38.0 source on GitHub; the hosted Mend app may run another version;
  [no rebasing if you have made edits](https://docs.renovatebot.com/updating-rebasing/#no-rebasing-if-you-have-made-edits)).
  So update the branch only just before merging. If the pull request conflicts or needs a newer version after that,
  tick the rebase checkbox, which recreates the branch and needs a new review.
- We do not set `gitIgnoredAuthors` to the owner's email: Renovate would then also overwrite the owner's own fix
  commits on its branches, and the address would be in the repository.
- No Renovate automerge: the docs advise against `conflicted` with automerge, which could break `main` or never merge
  under the up-to-date rule.
- Decision 5's note that the strict ruleset needs Renovate's rebases no longer holds; the base merge meets the rule.

Confirmation: `scripts/policy/renovate-config.test.ts` checks `rebaseWhen: "conflicted"`, that neither
`automerge`, `gitIgnoredAuthors` nor `keepUpdatedLabel` is set, and that no package rule sets `rebaseWhen` or
`automerge`; `bun run renovate:check` validates the file with `--strict`.
