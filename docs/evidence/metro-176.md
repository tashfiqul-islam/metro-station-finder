# METRO-176 evidence: branch coverage for packages/core and packages/contracts on Vitest

Date: 2026-12-13. Base: `214c5e4` (`feature/metro-rebuild`). Ticket: `metro-station-finder/planning#176`. Hosted run IDs are in the pull request. Labels: Repo-verified (run here), Context7-verified, Web-verified, Unverified.

## Decision (CTO, 2026-12-13)

Narrow [ADR-0016](../adr/0016-test-runner.md) stage 4: move the `packages/core` and `packages/contracts` tests from Bun test to a Vitest node project with statements, lines, functions and branches at 100 per file. `scripts/` stays on Bun test. Shuffle, the printed seed and the shared-options rule are unchanged. The ADR carries a dated amendment.

## Sources (Vitest 5.1.0 from `bun.lock`, read 2026-12-13)

- Context7-verified (`/vitest-dev/vitest`; it has no 5.1.0 index and served the current docs): `test.projects` takes directory names and inline objects, and an inline project may set `name`, `root`, `environment` and `include`; `coverage` is one of the options a project cannot set (it is inherited from the root); `coverage.include` adds files no test loads; `coverage.thresholds.perFile: true` checks each file against the top-level thresholds. Sources: `docs/guide/projects.md`, `docs/config/coverage.md`, `packages/vitest/src/node/types/config.ts` in `vitest-dev/vitest`.
- Repo-verified: the installed provider is `@vitest/coverage-istanbul` 5.1.0, the one the apps already use.

## What changed

- Root `vitest.config.ts`: two inline node projects (`core`, `contracts`, each spreading `sharedTestOptions`), `packages/*/src/**/*.ts` added to `coverage.include`, the test-file exclude widened to `{apps,packages}/*/src/**/*.test.{ts,tsx}`. The thresholds are unchanged (perFile, 100 on all four metrics).
- The 12 test files (13 after merging METRO-169, whose `station-ids.test.ts` was ported the same way) import `describe`, `expect` and `test` from `vitest`; nothing else in them changed, so no assertion was weakened or removed.
- `bunfig.toml` ignores `packages/core/**` and `packages/contracts/**`; `tsconfig.test.json` no longer includes package tests; new `tsconfig.package-test.json` (ten projects in `tsc -b`); `.oxlintrc.json` bans `vitest` imports only under `scripts/`.
- `scripts/gates/coverage-scope.ts` reads only `coverage/vitest/lcov.info`: Bun no longer runs product source. The core barrel `packages/core/src/index.ts` joins `fare-matrix.ts` as an exemption (istanbul counts no statement for `export ... from`, so it never appears in the report); a test fails if the barrel holds anything but re-export lines.
- New `scripts/policy/vitest-coverage.test.ts`; updated `configuration.test.ts`, `coverage-scope.test.ts`, `test-hygiene.test.ts`, `tsc-build.test.ts`.

## Rulings

- Inline projects, no `vitest.config.ts` per package · the dependency-cruiser rules `core-imports-only-core` and `contracts-imports-only-core-and-schema-library` reject a test-runner import under `packages/*`; five violations when the first version used per-package configs; loosening a layer rule is gate policy, so none was touched · Repo-verified (`bun run imports:check`) · cost if wrong: the "every project spreads `sharedTestOptions`" scan in `scripts/gates/configuration.ts` does not see an inline project, so `vitest-coverage.test.ts` pins `sequence.shuffle` for both.
- Coverage is merged across projects in one run · one lcov file, one gate · a core branch is also counted when only an `apps/web` test reaches it · Repo-verified that core and contracts alone are at 100 percent (see below), so nothing is masked today · cost if wrong: a future core branch could be covered only by a web test.
- `coverage:scope` drops Bun's lcov · Bun runs only `scripts/`, which is not product source · Repo-verified by `coverage-scope.test.ts` · cost if wrong: none; a product file listed only in Bun's report is now reported.

## AC1: a fixture with an untested branch fails the gate (Repo-verified)

`scripts/policy/vitest-coverage.test.ts` runs Vitest in a throwaway project that takes the core project options and the real root `coverage` options and covers `flag ? 1 : 2` with a test for one arm only. It fails with exit code 1 (`Coverage for branches (50%) does not meet ... threshold (100%)`); the same fixture with both arms tested passes. Before the root config listed the packages, the config-shape tests of this file failed (RED run: 6 of 7 failed, among them the missing projects and the untested-branch fixture, which could not load the core project).

## Measurements (Repo-verified, Windows, one run each)

- Core and contracts alone, with the real coverage options: 12 test files, 83 tests; statements 111/111, branches 91/91, functions 25/25, lines 95/95 (100 percent on every file). No new test was needed and no code was excluded.
- Full `vitest run --coverage`: 78 files, 745 tests, 118 files fully covered, 100 percent on every metric (1917 statements, 1089 branches, 507 functions, 1648 lines).
- Known quirk, not changed here: `vitest run --coverage --project <name>` prints 0 of 0 for every metric, also for `api` on the base commit, so a project cannot be coverage-checked alone with that flag.

## CI `Checks` time

Baseline: the `Checks` job of the nine most recent successful `Quality` runs on `feature/metro-rebuild` before this change (run IDs 49068051231 down to 43987622674; `gh run view --json jobs`): 78, 67, 85, 80, 100, 82, 79, 93 and 76 s; median 80 s. Repo-verified.

After: pull request 173, `Quality` run 49072607546 on head `20720db` (all jobs green): `Checks` 72 s (05:38:22 to 05:39:34 UTC). That is 8 s under the baseline median and inside its range, so the change is not measurable from one run (Repo-verified, `gh run view --json jobs`; not a median). Locally `vitest run --coverage` takes 9 to 12 s for the 83 files; Bun lost the package test files from its suite.

An earlier run of this branch (run 49070273333) stopped at lint in 18 s because the integration branch had gained a Bun-style `packages/core/src/stations/station-ids.test.ts`; merging the base and porting that file fixed it. One run (49071959589) failed in `Smoke webkit 3/4`, `offline-shell.e2e.ts` METRO-106 "a second tab ... offered the reload" (`shellReady` saw "no controller" for 20 s); the rerun on the next commit passed. That file and the code under test are not touched by this change (Unverified whether it is a known flake).
