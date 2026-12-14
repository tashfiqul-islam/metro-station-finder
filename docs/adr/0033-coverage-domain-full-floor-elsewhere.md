# ADR-0033: Coverage: 100% for the domain, a floor elsewhere

- Status: Accepted
- Date: 2026-12-14
- Ticket and specification: metro-station-finder/planning#214, no specification

## Context

Since METRO-94 and METRO-126 every file had to reach 100 percent per-file coverage: lines and functions for the `scripts/` files Bun runs (`bunfig.toml`), and statements, lines, functions and branches for every file in the one Vitest run (`vitest.config.ts`). The 2026-12-14 foundation re-audit scored solo sustainability 5 of 10: about 32,900 lines of `scripts/` against 25,900 lines of product code. Part of that weight is tests written to satisfy the gate rather than to prove behaviour. In planning#205 a default parameter, `() => null`, that no caller used left `scripts/ci/workflow-policy.ts` at 98.55 percent function coverage, and the gate failed CI for a change with no behavioural defect (fixed in commit 77ace3c by deleting the default).

## Decision

We will keep 100 percent per file on all four measures for `packages/core` and `packages/contracts`, the pure domain and the wire shapes, where every branch is a fare, distance or contract rule.

We will apply a per-file floor of 80 percent lines and functions to every other measured file: the `scripts/` files under Bun, and `apps/web` under Vitest. `apps/api` keeps its 100 percent glob until the owner rules on it (planning#214 named only `scripts/` and `apps/web`).

The Vitest config states the floor at the top level and the full gate as glob thresholds, each with its own `perFile: true`, because a glob does not inherit the top-level `perFile` (Vitest coverage documentation, Context7-verified).

## Consequences

- Tests in `scripts/` and `apps/web` are written for behaviour; an unreachable default or a defensive branch no longer fails CI.
- The floor still fails a file that most tests skip, and `coverage:scope` still fails a product file no test loads.
- Cost if wrong: a regression in a lightly tested `scripts/` or `apps/web` path reaches `main` where 100 percent would have forced a test. The domain rules, the contracts and the browser journeys keep their full checks, so the exposure is tooling and UI code paths below the floor.

## Alternatives considered

- Keep 100 percent everywhere. Rejected: it rewards tests that execute lines without asserting behaviour, and it fails CI on dead code instead of defects.
- Drop the gate outside the domain. Rejected: a floor still catches a file that its tests barely touch.

## Confirmation

- `scripts/policy/coverage.test.ts`: a `scripts/` file with 79 of 100 functions covered fails Bun's gate; 80 passes.
- `scripts/policy/vitest-coverage.test.ts`: the thresholds are exactly the floor plus the full globs; an untested branch fails under `packages/core` and passes under `apps/web`; a web file at 60 percent of functions fails.
