# Testing and bugs

Read when: writing or changing tests, fixing a bug, reproducing a CI failure or changing a test runner, coverage or lint setting.

## Rules

- Layers (all in CI; browser journeys are not in `check`): unit tests for `scripts` run with `bun test` as colocated `*.test.ts`; core and contracts run in node, `apps/api` in workerd and `apps/web` in happy-dom, all via `bun run test:vitest`; browser and accessibility journeys are `e2e/*.e2e.ts` run by `bun run build` then `bun run smoke` (Chromium locally; with `CI=true` also Firefox, WebKit and a mobile viewport: a hosted PR runs Chromium only; a push after merge and a dispatch run all four). These checks do not prove product parity or accessibility conformance.
- Layout: each unit, component or integration test sits next to its source; browser tests live in `e2e/`. A shared helper stays in its project until two packages need it (no `packages/test-utils` before). Configuration decides the runner: `vitest.config.ts` projects list what Vitest runs and `bunfig.toml` `[test] pathIgnorePatterns` keeps Bun off those files.
- Coverage gates: Bun enforces `lines` and `functions` at 100 percent per file on every file a Bun test loads, with no `coveragePathIgnorePatterns`; Vitest (istanbul, one run) enforces `statements`, `lines`, `functions` and `branches` at 100 per file under `apps/*/src` and `packages/*/src`. Bun cannot measure branches; lint rules guard weak tests. Bun reports only files a test loads: write scripts as a testable module plus a one-line entry guard and never load an entry that runs on import. Exception: `apps/web/src/main.test.tsx` imports `main.tsx` to prove its wiring, so keep logic out of `main.tsx`.
- Order: `bunfig.toml` sets `randomize = true` and never a `seed`; `vitest.shared.ts` sets `sequence.shuffle: true` and never a `seed`, and every Vitest config spreads `sharedTestOptions`. Playwright in CI uses `bun run smoke -- --shuffle`. Tests must not depend on file or declaration order: keep state per test, restore globals and `process.exitCode`, use per-test `mkdtemp` directories.
- Reproduce a CI failure from the printed seed: run the full `bun test --parallel=4 --seed N` first; if it does not reproduce, try serial `bun test --seed N`; narrow to one file last. Vitest: `bun run test:vitest -- --sequence.seed=N`. Playwright (`CI=true`): `bun run smoke -- --shuffle S --project=P --shard=k/N` from the shard's log. Fix the test coupling; never remove `randomize`, pin a seed or loosen an assertion.
- `check` runs `bun test --parallel=4` with isolation on; never `--no-isolate`. Parallel safety: no fixed paths or global state, `cleanGitEnv()` from `scripts/lib/git-env.ts` for git fixtures, directories removed in `finally`, an explicit timeout on a process-spawning test.
- Determinism: no retries (`retries: 0`; a flaky test is a defect), no sleeps as synchronization (wait on observable state), no network, clock or randomness without a seam.
- Hygiene: Bun tests use the injected globals (`bun-types/test-globals`), never `bun:test` imports. Vitest files import from `"vitest"` (globals off). Fix a lint finding by strengthening the test, never with a disable comment or a dropped rule. Web tests call `cleanup()` and set `IS_REACT_ACT_ENVIRONMENT` in `beforeAll`.
- Version sync: `vitest`, `@vitest/coverage-istanbul` and `@cloudflare/vitest-plugin` are exact pins; `vitest` equals its coverage package and sits inside the plugin's peer range. The API Vitest project reads the real `apps/api/wrangler.jsonc`; no second `wrangler.*.jsonc`. `scripts/` and non-test `src/` code may not import `vitest`; never list a Vitest-run directory.
- E2E fixtures (`e2e/fixtures.ts`) apply to every test: a console error, an uncaught page error or a page left open with an axe violation fails it. A deliberate error uses `allowedConsoleError`. `bun run smoke` rebuilds the web app with `VITE_GOOGLE_MAPS_API_KEY=fake-key-for-tests`, Vitest blanks the key, and every journey that opens `/` calls `installMapsStub` (`e2e/maps-stub.ts`): no automated run reaches Google.
- Service workers: `serviceWorkers: "block"` by default; only `offline-shell` and the lab spec allow one. Stubs miss a worker-controlled page in some browsers, so those specs call `workerMayControl` (`e2e/maps-stub.ts`; the place-search helpers then throw).
- Bugs: reproduce the observed failure before a fix; record base revision, expected behavior and the smallest relevant source path. A failing regression proves behavior, not implementation. Keep settled seams (fixtures, provider and contract boundaries, Workers integration, browser journeys). Cover invalid input, empty data, failed provider and recovery. Never weaken or skip to pass. Record exact checks and omissions ([quality gates](quality-gates.md)); documentation tasks verify links and routing without claiming app checks ran.

## Enforced by

- `scripts/gates/configuration.ts` (in `check`): fails when the Order rule breaks, and on a root `projects` directory Bun does not ignore.
- `scripts/policy/coverage.test.ts`: fails if an uncovered file passes the gate or Bun starts emitting branch records (then add a branch threshold).
- `scripts/gates/vitest-sync.test.ts`, `scripts/policy/{test-order,test-hygiene,vitest-coverage}.test.ts`, `scripts/gates/coverage-scope.ts`: fail on the drift each names. Fix code or test, not the check.

## Read more

- [ADR-0005](../adr/0005-test-strategy.md), [ADR-0016](../adr/0016-test-runner.md), [moved testing detail](../evidence/metro-86-moved-testing.md).
