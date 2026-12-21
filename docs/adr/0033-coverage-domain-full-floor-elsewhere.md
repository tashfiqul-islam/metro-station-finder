# ADR-0033: Coverage: 100% for the domain, a floor elsewhere

- Status: Accepted
- Date: 2026-12-14

## Context

Every file used to need 100 percent per-file coverage, under Bun for `scripts/` (`bunfig.toml`) and under Vitest for the rest (`vitest.config.ts`). For a one-person project that rewarded tests written to satisfy the gate rather than to prove behaviour, and it failed CI on unreachable defaults with no behavioural defect.

## Decision

- `packages/core`, `packages/contracts` and `apps/api` keep 100 percent per file on statements, lines, functions and branches. Every branch there is a fare, distance, contract or API rule.
- Every other measured file has a per-file floor of 80 percent lines and functions: the `scripts/` files under Bun (`coverageThreshold` in `bunfig.toml`) and `apps/web` under Vitest.
- `vitest.config.ts` states the floor at the top level and the full gate as glob thresholds, each with its own `perFile: true`, because a glob does not inherit the top-level `perFile`.

## Consequences

- Tests in `scripts/` and `apps/web` are written for behaviour; a defensive branch no longer fails CI.
- The floor still fails a file its tests barely touch, and `coverage:scope` still fails a product file no test loads.
- Cost if wrong: a regression in a lightly tested `scripts/` or `apps/web` path can reach `main`. The domain, contracts, API and browser journeys keep their full checks.

Enforced by: `scripts/policy/coverage.test.ts`, `scripts/policy/vitest-coverage.test.ts`.
