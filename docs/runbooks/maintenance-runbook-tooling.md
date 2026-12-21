# Maintenance runbook, part 2: tooling and tracker sync

Part 2 of the [maintenance runbook](maintenance-runbook.md). Operator procedures run by the owner or on a trigger. The standing rules are in [maintenance](../agents/maintenance.md).

## Wrangler types check on Windows

Wrangler 4.156.1 fixed `wrangler types --check` failing on CRLF checkouts (audit row RT-17). Installed when METRO-49 was decided: wrangler 4.156.0, which predates the fix; the newest published was 4.157.0. Bumping was out of scope there ([ADR-0014](../adr/0014-language-level-and-worker-types.md)).

Tracking: Create a ticket in the [tracker](../agents/tracker.md) when Renovate proposes wrangler >= 4.156.1.

Precondition: the checkout must really have CRLF working files, otherwise the re-test proves nothing. `git config core.autocrlf` must print `true`, and `.gitattributes` must not force `eol=lf` for the file. The repository's `.gitattributes` currently has `* text=auto eol=lf`, which does force LF: for the re-test, temporarily use `git -c core.eol=crlf` with an override line `apps/api/worker-configuration.d.ts text eol=crlf` in `.git/info/attributes` (it takes precedence and is not committed). Verify with `git ls-files --eol apps/api/worker-configuration.d.ts`: the working-tree column must read `w/crlf`.

Re-test after the next wrangler bump, on Windows:

1. `mise exec -- bun run bootstrap`, then confirm `bunx wrangler --version` is at least 4.156.1.
2. `mise exec -- bun run --cwd apps/api types`, then `mise exec -- bun run types:check`. It must report the types as up to date. Re-checking out `apps/api/worker-configuration.d.ts` with CRLF endings (delete it and `git checkout` it) and running `types:check` again must still pass.
3. Commit the regenerated file if its runtime header changed. Record the result in the bump's ticket and delete this step if it passed.

## Hosted Quality speed (METRO-90)

`Build and smoke` (Chromium) and `smoke` (Firefox, WebKit, mobile viewport; push, `workflow_dispatch` and pull requests that touch the web app, e2e or dependencies) run in parallel with the same setup block (keep the two identical by hand). The Playwright install step has `timeout-minutes: 6` and one bounded retry, and its apt archives are cached, because the Ubuntu mirror download stalled or crawled in seven hosted installs. Both caches are saved right after the install, before the build and smoke steps run. Neither cache may ever enter a credentialed job (the preview job). Measurements and rejected options: [evidence](https://github.com/tashfiqul-islam/metro-station-finder/blob/docs-archive-2026-12/docs/evidence/metro-90.md).

## Mise install and GitHub release 504s (METRO-97)

Uncredentialed jobs (Changes, Checks, Security, Build and smoke, Smoke, Quality gates, Reviewer record) leave `jdx/mise-action`'s cache on: it restores the mise binary and the installed tools, and saves once after a miss, so a warm job makes no github.com release request. A credentialed job (the Cloudflare preview) must not restore a cache, so its install is a chain of three attempts: step `timeout-minutes` at most 5, `continue-on-error` on all but the last, each retry and the `sleep` step before it gated on exactly the previous attempt's `outcome == 'failure'`, unique ids, and attempts plus pauses plus a 180 s margin inside the job's `timeout-minutes`. METRO-99 applies the same chain to every other credentialed workflow: production deploy keeps three attempts (job limit 30 min); token check and preview cleanup use two attempts with one 30 s pause and a 12 minute job limit. A new credentialed job that installs mise copies the chain; no test enforces its shape since planning#320, but `ci-hardening.test.ts` still fails any cache it restores. Measurements: [evidence](https://github.com/tashfiqul-islam/metro-station-finder/blob/docs-archive-2026-12/docs/evidence/metro-97.md), [METRO-99](../evidence/metro-99.md).

## Monthly dependency bump (planning#171)

Renovate reads its configuration only from the default branch, `main` since the switch ([ADR-0008](../adr/0008-default-branch-switch.md)), so if installed, it would open its pull requests against `main`. Confirmed (`gh pr list --author app/renovate --state all`, 2026-12-16): Renovate opens no pull requests today; its only pull request is the onboarding PR #8 against `master`, closed unmerged on 2026-01-09. Confirmed (`gh issue list --search "Dependency Dashboard" --state all`, 2026-12-16): no Dependency Dashboard issue exists. Whether the app is still installed is Unverified ([cutover runbook](cutover-runbook-switch.md) step 3.3). Run this manual bump only while Renovate opens no pull requests: an agent bumps the pins by hand once a month, in one ticket and one pull request per run.

1. List candidates. For every direct dependency in each `package.json` (and the root `overrides`) and every tool in `mise.toml`, find the newest stable release in the same major that is at least three days old: `npm view <package> time --json` (or the tool's GitHub releases). Never a `-beta`, `-rc`, `canary` or `experimental` tag. Majors go to their own ticket.
2. Read the release notes for every version crossed (official changelog or release page; Context7 where it has the package) and note breaking or behavioural changes for the pull request.
3. Bump the exact pins. npm packages: edit the manifests and run `mise exec -- bun install`, which rewrites `bun.lock`. Tools: edit `mise.toml` (Bun and Node also in the root `engines` and `packageManager`, hk in `hk.pkl`), run `mise lock`, review `git diff mise.lock .mise`, then `mise install --locked` and `mise exec -- hk install --mise`.
4. Regenerate what a version owns: `bun run --cwd apps/api types` after a wrangler bump; tests that edit real lock text (`scripts/gates/mise-lock.test.ts`, `scripts/gates/vitest-sync.test.ts`) name versions and follow the new ones. Never loosen a guard to pass.
5. Re-check every standing exception in [ADR-0004](../adr/0004-supply-chain-and-ci-policy.md): the `bun audit` result with no `--ignore`, the `ws` override's removal condition, the Renovate trust exception (`@yarnpkg/libzip` version in the Renovate sidecar lock).
6. Run `bun run check`, `bun run build`, `bun run bundle:check` (report the first-visit and total JS numbers before and after; a bump that breaks a limit stops the run) and the Chromium smoke; hosted CI runs all four projects on a pull request or `main` push that touches the web app (Chromium only on one that does not) and on a `workflow_dispatch` on `main`.
7. The pull request carries a table of package, old and new version, release date and notable changes, and needs independent review like any other change.
