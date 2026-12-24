# Testing and bugs

Read when: writing or changing tests, fixing a bug, reproducing a CI failure or changing a test runner, coverage or lint setting.

## Rules

- Layers: `bun test` runs the `scripts/` tests. `bun run test:vitest` runs core and contracts in Node, `apps/api` in workerd and `apps/web` in happy-dom. `bun run build` then `bun run smoke` runs the browser journeys, `e2e/*.e2e.ts`, in Chromium; CI adds Firefox, WebKit and a phone. Tests sit next to their source.
- Coverage ([ADR-0033](../adr/0033-full-coverage.md)): 100 percent in every measured file, on every measure the tool reports. Vitest reports statements, branches, functions and lines; Bun reports only functions and lines. For each gap, first ask whether the code can run at all: delete code that cannot, and test the rest through behavior a user or caller can see. No coverage-ignore comments, no new exclusions, no test that only touches lines, and no removed validation or error handling. Bun reports only the files a test loads, so write a script as a testable module with a one-line entry guard. Running one Bun test file can exit 1 on coverage although its tests pass: judge it by the pass and fail counts. Keep logic out of `apps/web/src/main.tsx`.
- A test title is one plain sentence about behavior, with no ticket codes.
- Order is random, with a printed seed and never a fixed one. Keep state inside each test, restore globals and `process.exitCode`, and use a new `mkdtemp` directory per test.
- Reproduce a CI failure from its seed: `bun test --parallel=4 --seed N`, then `bun test --seed N`, then one file. Vitest: `bun run test:vitest -- --sequence.seed=N`. Playwright: `bun run smoke -- --shuffle S --project=P --shard=k/N`. Fix the coupling; never pin a seed.
- A flaky test is a defect: no retries and no `--no-isolate`. No fixed paths, sleeps, network, clock or randomness without a seam. Use `cleanGitEnv()` for git fixtures, remove directories in `finally`, and time-limit tests that start a process.
- Bun tests use the injected globals, never `bun:test` imports; Vitest files import from `vitest`. Fix a lint finding by strengthening the test, never with a disable comment.
- Web tests call `cleanup()` and declare an expected `console.error` with `allowConsoleError(expected)`, never a spy. `apps/web/vitest.setup.ts` turns on React's act environment for all of them; a test file does not set it up again. A test that renders a lazy screen loads it first with `preloadLazy` and `COLD_GRAPH_MS` (`apps/web/test-support/lazy.ts`), never with a longer timeout.
- `e2e/fixtures.ts` fails a journey on a console error, a page error or an axe violation; a deliberate error uses `allowedConsoleError`. Every journey that opens `/` calls `installMapsStub`, so no automated run reaches Google. Service workers are blocked unless a spec calls `workerMayControl`.
- Bugs: reproduce the failure before fixing it, and record the base revision and the expected behavior. Cover invalid input, empty data, provider failure and recovery. Passing checks do not prove accessibility conformance.

## Enforced by

- `scripts/gates/configuration.ts`: the order settings. `scripts/gates/configuration.test.ts`: every test file has exactly one runner.
- `coverageThreshold` in `bunfig.toml` and `coverage.thresholds` in `vitest.config.ts`. Fix the code or the test, not the threshold.

## Read more

- [ADR-0016](../adr/0016-test-runner.md), [ADR-0017](../adr/0017-browser-test-tool.md).
