# ADR-0033: Full test coverage in every file

- Status: Accepted
- Date: 2026-12-24

## Context

One person maintains the app and often returns after months. A line that no test runs is a line nobody can change with confidence, and a lower limit hides which lines those are.

## Decision

- Every measured file has 100 percent coverage on every measure its tool reports. Vitest reports statements, branches, functions and lines for `apps/` and `packages/`. Bun reports only functions and lines for `scripts/`.
- The limit holds per file, not on average.
- Code that cannot run is deleted, not excluded. There are no coverage-ignore comments and no new exclusions.
- A gap is closed by a test of behaviour that a user or a caller can see, never by a test that only runs the line. Validation and error handling are never removed to reach the limit.

## Consequences

- An untested line or branch fails CI in the pull request that adds it.
- A defensive default that nothing can reach must go, or become a case a test can prove.
- Full coverage shows that code ran, not that it is right. Review and the browser journeys still matter.

Enforced by: `coverage.thresholds` in `vitest.config.ts` and `coverageThreshold` in `bunfig.toml`.
