# Quality gates

Read when: finishing or reviewing work, changing a check, hook, workflow or required status, or reporting what ran.

## Rules

- Setup is in [maintenance](maintenance.md). Hooks need `mise` on PATH, write local Git configuration only and are bypassable; CI is authoritative.
- Pre-commit stashes unstaged edits, runs `bun run check:fast` on the staged snapshot and restores edits on success or failure; it never auto-fixes or stages. Pre-push runs `push-fast` (`check:fast`) and `scan`. `check`, `build`, `smoke` and `bundle:check` run in CI only. The `commit-msg` hook runs `scripts/ci/commit-message.ts`: Conventional Commits (types are listed in the script; merge and revert subjects pass) and no AI-agent `Signed-off-by`. CI checks every commit in the PR range. Attribution: [workflow](workflow.md#attribution).
- Canonical checks: `bun run check:fast` (format, type-aware lint, fixture coordinates); `bun run check` (`check:fast`, imports, Knip x2, links, types, workflow lint, Renovate, tests, `tsc -b`); then `bun run build`, `bun run smoke`, `bun run bundle:check`, `bun run scan`. In CI `Checks` runs `bun run check:timed`: exactly `check`'s commands, in order, fail-fast; `package.json` stays the one source of truth.
- `.github/workflows/quality.yml` runs on PRs to `main` and on `main` pushes. `Checks` always runs the full check and scans. The browser jobs `build` and `smoke` run only when `changes` reports `product` as `true`: a path that can change what ships or what browsers run (`apps/`, `packages/`, `e2e/`, build and smoke code, dependencies, build config) or any path off the non-product list (docs, other scripts, `.github/`, `.claude/`, root markdown, lint and editor config). The `Quality gates` aggregate always runs, needs `changes`, `checks`, `build` and `smoke`, and accepts only explicit success, except a skipped `build` or `smoke` on a PR or `main` push when `product` is exactly `false`. A manual run counts only on `main`. Doubt (error, empty diff, other event) runs everything. Browser job `if`s never use `always()` or `!cancelled()`. Never use workflow-level `paths` filters: a path-skipped required check stays Pending.
- Lab vitals: Chromium-only `e2e/web-vitals-lab.e2e.ts` fails above LCP 2500 ms or CLS 0.1, and above the 2,500 ms target on Slow 4G (median of seven cold phone loads; ADR-0036, ADR-0037), where any single load with CLS above 0.1 also fails; `bundle:check` enforces two budgets, first-visit JS and total JS (`scripts/gates/bundle-budget.ts`, planning#321); a limit changes only by an ADR naming the performance reason (ADR-0035).
- Deployment jobs: the credentialed `preview` job (same-repository pull requests) and `production-deploy` (owner-approved tags or a `main` dispatch); no other job deploys. Workflow pin, permission and cache rules: [maintenance](maintenance.md). Keep required check names; coordinate before a rename.
- `Reviewer record` is a commit status, not a check run (why, 1000-status cap: [evidence](../evidence/metro-256.md)). Pending blocks the merge (ADR-0038).
- The ruleset on `main` (26467450) requires exact checks `Quality gates`, `Reviewer record`, `Dependency review`, `Analyze (javascript-typescript)`, `Analyze (actions)` (GitHub Actions, 15368) and `CodeQL` (GitHub Advanced Security, 57789), strict (branches up to date). Also pull requests, signed commits, resolved conversations and no force-push, deletion or bypass. `legacy-master` (29609628): no deletion or force-push; it archives `master`, deleted at the switch. Each `main` push gets its own Quality run; fix a broken base forward. CODEOWNERS (@tashfiqul-islam) cannot force owner approval of gate policy. Record the actual remote rule and any gap.
- Required, outside `Quality gates`: `dependency-review.yml` fails a PR adding a `high` or worse dependency (keep the dependency graph on); `codeql.yml` is the CodeQL advanced setup. Weekly `dependency-audit.yml` (`bun run scan:dependencies`) is not required.
- Hook bypass: the one exception to the hard rule is an owner-only emergency skip of a single named step (`fast`, `conventional`, `push-fast`, `scan`) for that one command only, never in a profile, `git config` or `.hkrc.pkl`. CI still runs, and the step is listed under "Checks not run". PowerShell: `$env:HK_SKIP_STEPS = 'scan'`, run, then `Remove-Item Env:HK_SKIP_STEPS`.
- Signatures: GitHub's "Verified" badge is authoritative. Locally check `gpg.format`, `commit.gpgsign` and `git verify-commit HEAD`; SSH signers must be in `gpg.ssh.allowedSignersFile`. "No public key" is a local keyring gap, not a bad signature.
- Report exact revision, commands and outcomes; a local pass is not hosted CI proof.

## Enforced by

- `scripts/ci/ci-results.ts` and `changes-workflow.test.ts`: fail the aggregate on a missing, cancelled or wrongly skipped job. `scripts/ci/changed-files.ts` decides `product` (fails to `true`); extend a list only via a reviewed, tested change.
- `scripts/policy/hooks.test.ts`, `scripts/gates/hooks-status.ts`, `scripts/ci/timed-check.test.ts`: fail on hook, restoration or `check:timed` drift. `scripts/ci/workflows.ts` (`lint:workflows`) and `ci-hardening.test.ts`: fail on unpinned or over-privileged workflows or a secret read outside a listed step (`permissionViolations` forbids `checks: write`); fix the workflow.
- `scripts/ci/advisory-workflows.test.ts`: fails if a security workflow or the token check changes triggers or stops scanning or failing as stated above.
- `scripts/ci/required-checks.test.ts`: each required Actions check except `Reviewer record` must name a job in `codeql.yml`, `dependency-review.yml` or `quality.yml`; `cutover:preflight` needs each in an active ruleset on `main`.
- `scripts/gates/fixture-coordinates.ts` (`check:fast`): fails a Dhaka lat/lng pair in tests, e2e files or fixtures unless it is a station point or on its `SYNTHETIC` list.
- `scripts/ci/data-source.ts` (`Evaluate the Reviewer record` job): fails a PR changing `dataset.ts` with no `Source: <http(s) URL>` body line.

## Read more

- [CI timings](../evidence/ci-timings-2026-11.md), [specification](../specifications/quality-gates.md).
