# METRO-128 evidence: the lab web-vitals spec runs alone

Recorded 2026-12-13 on branch `ticket/metro-128-vitals-lab-alone`, cut from `30fadab` (tip of `feature/metro-rebuild`). Labels: Repo-verified (read or run in this repository), Hosted-measured (read from a hosted run), Web-verified (official web source), Unverified.

## Cause and decision

On 2026-11-10 a local four-project shuffled smoke run measured the lab LCP at 2,600 ms against the 2,500 ms budget while nine other browsers ran, twice in separate attempts ([METRO-125](metro-125.md)). The cause is CPU contention and is Unverified beyond that. Owner decision (option A, 2026-12-13): the lab spec gets its own Playwright project and its own invocation on one worker, after the Chromium smoke. Not a project `dependencies` entry: Playwright does not run a dependent project when its dependency fails (Web-verified, [playwright.dev/docs/test-projects](https://playwright.dev/docs/test-projects)), so a failed shard would hide the lab verdict. Budget (LCP 2,500 ms, CLS 0.1), retries (0) and the spec are unchanged.

The lab check, its budgets and how to read a failure are in [METRO-44c](metro-44c.md). Run it locally with `bun run smoke -- --vitals-lab`; a bare `bun run smoke` runs the main run, then it.

## What changed (Repo-verified)

| Where                                                        | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `playwright.config.ts`                                       | New project `vitals-lab` (Desktop Chrome, `testMatch` the lab spec, `workers: 1`). `chromium` now ignores the spec as the other three already did. `SMOKE_VITALS_LAB=1` selects only `vitals-lab`; otherwise the project is absent. The lab run writes under `test-results/lab` and `playwright-report/lab`, so it never empties the main run's traces.                                                                                                                             |
| `scripts/smoke/smoke-port.ts` (`planSmokeRuns`, `smokeMain`) | A full `bun run smoke` is the main run, then the lab run. `--vitals-lab` is only the lab run. `--project=vitals-lab` or the lab spec's path is only the lab run (how to run it locally by name). Any other filter (`--project`, `--shard`, `--grep`, `-g`, `--tag`, a file path) is only the main run. A signal (Ctrl-C, CI cancel) on any run stops the plan with exit code 128 plus the signal number; no lab run follows. Every run happens; the exit code is the first failure. |
| `.github/workflows/quality.yml`                              | Step `Run the web-vitals lab spec alone` in `build` after the smoke step: `bun run smoke -- --shuffle --vitals-lab`, `if: ${{ !cancelled() && matrix.shard == '1/3' }}`. A failure fails `build` and so `Quality gates` (no change to `ci-results.ts`: it already requires every job in `needs` to succeed).                                                                                                                                                                        |
| `scripts/ci/workflow-policy.ts` (`vitalsLabViolations`)      | Fails unless the step exists exactly once, in `build`, after the smoke step, limited to one shard the matrix lists once, with `!cancelled()`, no `--project`, `--shard` or `--workers`, and no `continue-on-error`.                                                                                                                                                                                                                                                                 |

Why shard 1/3: the Chromium shards ran 152, 212 and 219 s on the base (below), so shard 1/3 has the most room. Why not a fourth job: a second runner would repeat the install and cache steps (about 1 minute) for a 15 second run.

## Isolation proof, structural (Repo-verified)

Playwright 1.64.1 (`bun.lock`), `CI=true`, `playwright test --list`:

- Main run (`SMOKE_VITALS_LAB=0`): 1,168 tests in 21 files across `chromium`, `firefox`, `webkit` and `mobile-chrome`; none is `web-vitals-lab`.
- Lab run (`SMOKE_VITALS_LAB=1`): 3 tests in 1 file, all `[vitals-lab]`, nothing else in the process.

So the spec never runs in a parallel project, in any shard or in a local four-project run. `scripts/smoke/smoke-port.test.ts` pins this (project lists with and without `CI`, `testIgnore` on every main project, `testMatch` and `workers: 1` on the lab project) and the run plan; `scripts/ci/quality-workflow.test.ts` pins the CI step. Each new test failed on the base before the change.

The acceptance line "20 consecutive local four-project shuffled runs show no LCP failure" was replaced by this structural proof plus three hosted runs (CTO decision, 2026-12-13); the 20 local runs were not run: other agents share the Windows machine and saturate its CPU, which is the contention this ticket removes. The structural proof above replaces it; hosted evidence is below.

Local check after the change (Windows, one run each, Repo-verified): `bun run smoke -- e2e/theme-colour.e2e.ts` (15 passed) then `bun run smoke -- --vitals-lab` (3 passed, `Running 3 tests using 1 worker`, `web-vitals-lab LCP=436ms CLS=0.0000`; controls LCP 3432 ms and CLS 0.1302). `test-results/` and `playwright-report/` of the first run were still there after the second, next to `lab/`.

## CI wall time

Base: Quality run 49081525859 on `30fadab` (Hosted-measured, job durations from the API; timeouts 10 min for `build`, 15 min for `smoke`).

| Job                               | Seconds | Share of timeout |
| --------------------------------- | ------- | ---------------- |
| Build and smoke 1/3               | 152     | 25 percent       |
| Build and smoke 2/3               | 212     | 35 percent       |
| Build and smoke 3/3               | 219     | 37 percent       |
| Smoke mobile-chrome 2/2 (longest) | 343     | 38 percent       |

Expected change: shard 1/3 gains one `vite build`, preview start and about 12 s of tests (local), and every Chromium shard loses the lab spec's share. The longest job is a `smoke` shard, not touched.
