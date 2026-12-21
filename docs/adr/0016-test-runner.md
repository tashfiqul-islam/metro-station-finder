# ADR-0016: Test runner for unit and integration tests

- Status: Accepted; supersedes ADR-0005
- Date: 2026-11-06

## Context

Bun's test runner cannot measure branch coverage, runs every file in one process (which forced a happy-dom global swap), runs API tests outside workerd where the Worker runs, and hides tests from the `jest/*` lint rules because they import `bun:test`. Cloudflare supports Vitest through `@cloudflare/vitest-plugin` for tests inside the Workers runtime. This record is the current statement of the test strategy.

## Decision

- Runners: Vitest runs `apps/api` in workerd through `@cloudflare/vitest-plugin`, `apps/web` in happy-dom, and `packages/core` and `packages/contracts` as node inline projects of the root `vitest.config.ts` (a per-package config would import the runner into `packages/*`, which layering forbids), in one istanbul coverage run. `bun test` runs `scripts/` only. Bun stays the package manager and script runtime.
- Coverage: per-file numbers are [ADR-0033](0033-coverage-domain-full-floor-elsewhere.md)'s. `coverage.include` makes Vitest report every product source file, so a file no test loads fails the floor instead of going unmeasured.
- Order: randomised with a printed seed (`sequence.shuffle`), no fixed seed, no retries.
- Imports: Vitest test files import from `vitest` with globals off, so the `jest/*` rules see them. `bun:test` is banned; the Vitest import is banned in `scripts/` and in production code.
- Versions: Vitest, the plugin and both coverage packages are pinned exactly, at the newest the release cooldown allows.
- Browser tests: Playwright Test ([ADR-0017](0017-browser-test-tool.md)) against the built app in workerd; Chromium locally, Chromium, Firefox, WebKit and mobile Chrome in CI; `retries: 0`; fixtures fail on console or page errors and axe violations; specs end in `.e2e.ts`.
- Canonical script names for hooks and CI: `check`, `smoke`, `build`, `bundle:check`, `scan`.

## Consequences

- Branch coverage per file, Worker code tested in its real runtime, and lint sees every test.
- Costs: a second copy of wrangler, miniflare and workerd, one more TypeScript project, and slower startup for small files.
- Two runners remain while `scripts/` stays on Bun. Moving it, and removing Bun's coverage settings and the tripwire in `scripts/policy/coverage.test.ts`, needs a measured go on full-suite time and branch-gate effort.
- Revisit when Bun ships branch coverage (the tripwire fires) and at each Vitest or plugin major.

Enforced by: `vitest.config.ts` thresholds, `scripts/policy/vitest-coverage.test.ts`, `scripts/gates/configuration.ts`, `scripts/policy/test-order.test.ts`, `scripts/policy/test-hygiene.test.ts`, `scripts/policy/coverage.test.ts`.
