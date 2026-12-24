# Quality gates

Read when: finishing or reviewing work, changing a check, hook, workflow or required status, or reporting what ran.

## Rules

### Local

- Setup is in [maintenance](maintenance.md). Hooks need `mise` on PATH and write local Git configuration only. They can be bypassed, so CI is authoritative.
- Pre-commit stashes unstaged edits, runs `bun run check:fast` on the staged files and restores the edits; it never fixes or stages anything. Pre-push runs `check:fast` and `scan`. The `commit-msg` hook runs `scripts/ci/commit-message.ts`: Conventional Commits, and no `Signed-off-by` from an AI agent. CI checks every commit of the pull request. Attribution: [workflow](workflow.md#attribution).
- `bun run check:fast`: format, type-aware lint, fixture coordinates, `tsc -b`. `bun run check`: that plus imports, Knip twice, links, Worker types, workflow lint, Renovate and all tests with coverage. Then `bun run build`, `bun run smoke`, `bun run bundle:check` and `bun run scan`.

### Hosted

- `.github/workflows/quality.yml` runs on pull requests to `main`, on pushes to `main` and by hand. `Checks` always runs `check` and the scans. `build`, `smoke` and the Cloudflare `preview` run only when `changes` reports `product` as `true`. The path lists live in `scripts/ci/changed-files.ts`, and any doubt (an error, an empty diff, another event) is `true`.
- The `Quality gates` aggregate always runs, needs `changes`, `checks`, `build` and `smoke`, and accepts only explicit success, except a skipped `build` or `smoke` on a pull request or `main` push when `product` is exactly `false`. A manual run counts only on `main`. Browser job `if`s never use `always()` or `!cancelled()`. Never use workflow-level `paths` filters: a required check skipped by path stays Pending.
- Lab vitals: `e2e/web-vitals-lab.e2e.ts` (Chromium only) fails above LCP 2,500 ms or CLS 0.1, also on Slow 4G (median of seven cold phone loads, and any single load above CLS 0.1; [ADR-0036](../adr/0036-slow-4g-lcp-home-screen-preload.md)). `bundle:check` holds two JavaScript budgets, which change only in [ADR-0035](../adr/0035-bundle-limits-from-a-performance-target.md).
- Only two jobs deploy: `preview` (same-repository pull requests) and `production-deploy` (owner-approved tags or a `main` dispatch). Pin, permission and cache rules: [maintenance](maintenance.md). Keep required check names; agree a rename first.
- `Reviewer record` is a commit status, not a check run, because the ruleset ignores a check run made this way. Pending blocks the merge ([ADR-0038](../adr/0038-right-sized-pr-workflow.md)).
- The ruleset on `main` (26467450) requires exactly `Quality gates`, `Reviewer record`, `Dependency review`, `Analyze (javascript-typescript)`, `Analyze (actions)` (GitHub Actions, 15368) and `CodeQL` (GitHub Advanced Security, 57789). It is not strict: a branch need not be up to date. It also requires pull requests, signed commits and resolved conversations, and allows no force-push, deletion or bypass actor. `legacy-master` (29609628) allows no deletion or force-push. Each `main` push gets its own Quality run; fix a broken `main` forward. CODEOWNERS cannot force the owner's approval of gate policy. Record the actual remote rule and any gap.
- Required outside `Quality gates`: `codeql.yml` holds CodeQL and the `Dependency review` job, which fails a pull request that adds a `high` or worse vulnerable dependency (keep the dependency graph on). The weekly `audit` job of `scheduled-checks.yml` is not required.

### Exceptions, signatures and reports

- Hook bypass: the one exception to the hard rule is an owner-only emergency skip of a single named step (`fast`, `conventional`, `push-fast`, `scan`) for that one command only, never in a profile, `git config` or `.hkrc.pkl`. CI still runs, and the step is listed under "Checks not run". PowerShell: `$env:HK_SKIP_STEPS = 'scan'`, run, then `Remove-Item Env:HK_SKIP_STEPS`.
- Signatures: GitHub's "Verified" badge is authoritative. Locally check `gpg.format`, `commit.gpgsign` and `git verify-commit HEAD`; SSH signers must be in `gpg.ssh.allowedSignersFile`. "No public key" is a local keyring gap, not a bad signature.
- Report the exact revision, commands and outcomes. A local pass does not prove hosted CI.

## Enforced by

- `scripts/ci/ci-results.ts` and `changes-workflow.test.ts`: fail the aggregate on a missing, cancelled or wrongly skipped job. `scripts/ci/changed-files.ts` decides `product` (fails to `true`); extend a list only via a reviewed, tested change.
- `scripts/gates/hooks-status.ts` and its test: fail on hook or restoration drift, or a hook running the full `check`. `scripts/ci/workflows.ts` (`lint:workflows`: actionlint, zizmor pedantic) and `ci-hardening.test.ts`: fail on unpinned or over-privileged workflows or a credentialed pull request job open to forks or bots; fix the workflow.
- `scripts/ci/advisory-workflows.test.ts`: fails if a security workflow or the token check changes triggers or stops scanning or failing as stated above.
- `scripts/ci/required-checks.test.ts`: each required Actions check except `Reviewer record` must name a job in `codeql.yml` or `quality.yml`.
- `scripts/gates/fixture-coordinates.ts` (`check:fast`): fails a Dhaka lat/lng pair in tests, e2e files or fixtures unless it is a station point or on its `SYNTHETIC` list.
- `scripts/ci/data-source.ts` (`Evaluate the Reviewer record` job): fails a PR changing `dataset.ts` with no `Source: <http(s) URL>` body line.
