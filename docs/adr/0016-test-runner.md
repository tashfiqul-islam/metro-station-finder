# ADR-0016: Test runner for unit and integration tests

- Status: Accepted
- Date: 2026-11-06

## Context

Bun's test runner cannot measure branches and cannot run a test inside the Workers runtime. Vitest does both.

## Decision

- Vitest runs `apps/api` in workerd, `apps/web` in happy-dom, and `packages/core` and `packages/contracts` in Node, in one Istanbul coverage run. `bun test` runs `scripts/` only.
- Coverage limits are [ADR-0033](0033-full-coverage.md)'s. Vitest reports every product file, so a file that no test loads fails instead of going unmeasured.
- Test order is random with a printed seed. No fixed seed and no retries.
- Vitest files import from `vitest`, so the lint rules see them. `bun:test` imports are banned.
- Browser tests are Playwright's ([ADR-0017](0017-browser-test-tool.md)).

## Consequences

- Worker code is tested in its real runtime, at the cost of a second copy of Wrangler and workerd.
- Two runners remain. Revisit when Bun measures branches.

Enforced by: `vitest.config.ts`, `bunfig.toml` and `scripts/gates/configuration.ts`.
