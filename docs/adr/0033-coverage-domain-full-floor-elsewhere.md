# ADR-0033: Coverage: 100% for the domain, a floor elsewhere

- Status: Accepted
- Date: 2026-12-14

## Context

Every file used to need 100 percent per-file coverage, under Bun for `scripts/` (`bunfig.toml`) and under Vitest for the rest (`vitest.config.ts`). For a one-person project that rewarded tests written to satisfy the gate rather than to prove behaviour, and it failed CI on unreachable defaults with no behavioural defect.

## Decision

- `packages/core` and `packages/contracts` keep 100 percent per file on statements, lines, functions and branches. Every branch there is a fare, distance or contract rule.
- Every other measured file has a per-file floor of 80 percent lines and functions: the `scripts/` files under Bun (`coverageThreshold` in `bunfig.toml`; Bun does not enforce statements) and `apps/web` and `apps/api` under Vitest, which also holds statements to 80 percent.
- `vitest.config.ts` states the floor at the top level and the full gate as glob thresholds, each with its own `perFile: true`, because a glob does not inherit the top-level `perFile`.

## Consequences

- Tests in `scripts/` and `apps/web` are written for behaviour; a defensive branch no longer fails CI.
- The floor still fails a file its tests barely touch, and a product file no test loads is reported at 0 percent and fails it (Vitest `coverage.include` lists every product source, planning#221).
- Cost if wrong: a regression in a lightly tested `scripts/`, `apps/web` or `apps/api` path can reach `main`. The domain, contracts and browser journeys keep their full checks.

Enforced by: `vitest.config.ts` `coverage.thresholds` and `bunfig.toml` `coverageThreshold`.

## Amendments

- 2026-12-22, planning#325: `apps/api` moved from 100 percent to the floor.
