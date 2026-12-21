# Testing and bugs

Read when: writing or changing tests, fixing a bug, reproducing a CI failure or changing a test runner, coverage or lint setting.

## Rules

- Layers: `scripts` unit tests run with `bun test`; core and contracts run in node, `apps/api` in workerd and `apps/web` in happy-dom through `bun run test:vitest`; browser and accessibility journeys are `e2e/*.e2e.ts`, run by `bun run build` then `bun run smoke` (Chromium locally; CI adds Firefox, WebKit and a mobile viewport when the change can affect them, see [quality gates](quality-gates.md)). Passing checks do not prove parity or accessibility conformance.
- Layout: tests sit next to their source; browser tests live in `e2e/`. A shared helper stays in its project until two packages need it.
- Coverage ([ADR-0033](../adr/0033-coverage-domain-full-floor-elsewhere.md)): every loaded file needs 80 percent lines and functions; `packages/core`, `packages/contracts` and `apps/api` need 100 percent statements, lines, functions and branches. Bun reports only files a test loads, so write a script as a testable module plus a one-line entry guard. Keep logic out of `apps/web/src/main.tsx`, which `main.test.tsx` imports.
- Order is random: `bunfig.toml` `randomize = true`, Vitest `sequence.shuffle: true` through `sharedTestOptions`, Playwright `--shuffle` in CI, never a fixed seed. Keep state per test, restore globals and `process.exitCode`, and use per-test `mkdtemp` directories.
- Reproduce a CI failure from its seed: full `bun test --parallel=4 --seed N`, then serial `bun test --seed N`, then one file. Vitest: `bun run test:vitest -- --sequence.seed=N`. Playwright: `bun run smoke -- --shuffle S --project=P --shard=k/N`. Fix the coupling; never pin a seed.
- Never `--no-isolate` or retries (a flaky test is a defect). No fixed paths, global state, sleeps, network, clock or randomness without a seam. Use `cleanGitEnv()` for git fixtures, remove directories in `finally`, and time-limit process-spawning tests.
- A web test that renders a `lazyFeature` boundary preloads its chunks with `preloadLazy` and `COLD_GRAPH_MS` in `beforeAll` (`apps/web/test-support/lazy.ts`), never a longer `findBy` timeout.
- Hygiene: Bun tests use injected globals, never `bun:test` imports; Vitest files import from `"vitest"`. Fix a lint finding by strengthening the test, never with a disable comment. Web tests call `cleanup()`, set `IS_REACT_ACT_ENVIRONMENT`, and declare an expected `console.error` with `allowConsoleError(expected)`, never a spy.
- E2E fixtures (`e2e/fixtures.ts`) fail a test on a console error, a page error or an axe violation; a deliberate error uses `allowedConsoleError`. Smoke builds with a fake Maps key and every journey that opens `/` calls `installMapsStub`, so no automated run reaches Google. Service workers are blocked except in `offline-shell` and the lab spec, which call `workerMayControl`.
- Bugs: reproduce the failure before fixing; record base revision, expected behavior and the smallest source path. Keep settled seams. Cover invalid input, empty data, provider failure and recovery. A documentation task verifies links and routing and claims no app check it did not run.

## Enforced by

- `scripts/gates/configuration.ts`: the order settings and Bun's ignore list.
- `scripts/policy/coverage.test.ts`: the per-file floor; it also fails if Bun starts emitting branch records.
- `scripts/gates/vitest-sync.test.ts` (Vitest package pins), `scripts/policy/{test-order,test-hygiene,vitest-coverage}.test.ts`: the drift each names. Fix code or test, not the check.

## Read more

- [ADR-0016](../adr/0016-test-runner.md), [ADR-0017](../adr/0017-browser-test-tool.md).
