# Quality gates

Read when: finishing or reviewing work, changing a check, hook, workflow or required status, or reporting what ran.

## Rules

- Setup per checkout (linked worktrees too): `mise install --locked`, `mise exec -- bun run bootstrap`, `mise exec -- hk install --mise`. Hooks need `mise` on PATH and write local Git configuration only; they are bypassable local feedback, CI is authoritative.
- Pre-commit stashes unstaged edits, runs `bun run check:fast` on the staged snapshot and restores edits on success or failure; it never auto-fixes or stages. Untracked scratch files may fail it (safe). Pre-push runs `push-fast` (`check:fast`) and `scan`; `check`, `build`, `smoke` and `bundle:check` run in CI only, and the implementer runs `bun run check` once by hand before the PR. The `commit-msg` hook runs `scripts/ci/commit-message.ts`: Conventional Commits (`feat|fix|refactor|docs|test|chore|perf|ci|style|build|revert`, optional scope and `!`; merge and revert subjects pass) and no AI-agent `Signed-off-by`. CI checks every commit in the PR range the same way. Attribution is in [workflow](workflow.md#attribution).
- Canonical checks: `bun run check:fast` (format, type-aware lint, fixture coordinates); `bun run check` (`check:fast`, boundaries, imports, Knip x2, links, types, workflow lint, Renovate, `bun test`, `test:vitest`, coverage scope, `tsc -b`); then `bun run build`, `bun run smoke`, `bun run bundle:check`, `bun run scan`. In CI `Checks` runs `bun run check:timed`: exactly `check`'s commands, in order, fail-fast, plus a duration table; `package.json` stays the one source of truth.
- `.github/workflows/quality.yml` runs on PRs to `feature/metro-rebuild` or `main` and on integration pushes. Its jobs are `changes`, `checks`, `build` and `security`. The `Quality gates` aggregate always runs, needs all four, accepts only explicit success; the one exception is a skipped `build` when `changes` reported `docs_only` as exactly `true`: every changed path is markdown at the root or under `docs/`. Any error or other event means `false` and a full run. The `build` job `if` must not use `always()` or `!cancelled()`. Never use workflow-level `paths` filters: a path-skipped required check stays Pending.
- Lab vitals: Chromium-only `e2e/web-vitals-lab.e2e.ts` fails above LCP 2500 ms or CLS 0.1; `bundle:check` enforces bundle limits (ADR-0023, ADR-0029; [METRO-128](../evidence/metro-128.md)).
- Actions use full SHA pins, job-level read-only `contents` and no persisted checkout credentials. Caches are restored only in jobs without credentials. Superseded runs are cancelled only for pull requests. The only deployment job is the credentialed `preview` job. Keep the name `Quality gates`; coordinate required-check policy before a rename.
- External branch rules must require both exact checks, `Quality gates` and `Reviewer record`, from GitHub Actions on `feature/metro-rebuild` and `main`, plus pull requests, signed commits, resolved conversations and no force-push, deletion or bypass. `main` also requires an up-to-date branch; `feature/metro-rebuild` does not (owner turns it off in ruleset 26426527). Each integration push gets its own Quality run; fix a broken base forward. CODEOWNERS names @tashfiqul-islam for gate policy but cannot force owner approval (the sole owner cannot approve their own PR). Record the actual remote rule and any gap; local configuration never enforces it.
- Advisory workflows, outside `Quality gates` and not required until the owner adds them to both rulesets: `dependency-review.yml` fails a PR adding a `high` or worse dependency (keep the dependency graph on); `codeql.yml` is the CodeQL advanced setup; `dependency-audit.yml` runs `bun run scan:dependencies` weekly. Settings: `bun run github:settings` ([runbook](github-settings.md)).
- Hook bypass: none by default. Agents never bypass hooks or signing, so fix the failure. Never use `--no-verify` on `git commit` or `git push`. The one exception is an owner-only emergency skip of a single named step (`fast`, `conventional`, `push-fast`, `scan`) for that one command only, never in a profile, `git config` or `.hkrc.pkl` (it would persist); CI still runs and the step is listed under "Checks not run". PowerShell: `$env:HK_SKIP_STEPS = 'scan'; git push; Remove-Item Env:HK_SKIP_STEPS`.
- Signatures: GitHub's "Verified" badge is authoritative. Locally check `gpg.format`, `commit.gpgsign`, `gpg.ssh.allowedSignersFile` and `git verify-commit HEAD`. SSH signers must be in the allowed-signers file; "No public key" is a local keyring gap, not a bad signature.
- Report exact revision, commands and outcomes; a local pass is not hosted CI proof. Fixture git runs without inherited `GIT_*` variables (`scripts/lib/git-env.ts`).

## Enforced by

- `scripts/ci/ci-results.ts` and `changes-workflow.test.ts`: fail the aggregate on a missing, cancelled or wrongly skipped job. `scripts/ci/changed-files.ts` decides `docs_only`; extend its allow-list only via a reviewed, tested change.
- `scripts/policy/hooks.test.ts`, `scripts/gates/hooks-status.ts`, `scripts/ci/timed-check.test.ts`: fail on hook, restoration or `check:timed` drift. `scripts/ci/workflows.ts` (`lint:workflows`) and `ci-hardening.test.ts`: fail on unpinned or over-privileged workflows; fix the workflow.
- `scripts/ci/{dependency-review,codeql,dependency-audit}-workflow.test.ts`: fail if an advisory workflow gains secrets, caches or a `quality.yml` job.

- `scripts/gates/fixture-coordinates.ts` (`check:fast`): fails a Dhaka lat/lng pair in tests, e2e files or fixtures unless it is a station point or on its `SYNTHETIC` list.
- `scripts/ci/data-source.ts` (`Reviewer record` step): fails a PR changing `dataset.ts` with no `Source: <http(s) URL>` body line.

## Read more

- [Moved quality-gate detail](../evidence/metro-86-moved-quality-gates.md): `check:timed` edge cases, METRO-62 failure modes, dependency-review requirements, coverage notes.
- [METRO-12](../evidence/metro-12.md), [METRO-81](../evidence/metro-81.md), [CI timings](../evidence/ci-timings-2026-11.md), [specification](../specifications/quality-gates.md).
