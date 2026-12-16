# ADR-0032: React Compiler skip gate and the Babel 7 pin

- Status: Accepted
- Date: 2026-12-13
- Ticket and specification: planning#171 (slice of planning#181), CTO rulings of 2026-12-13

## Context

The React Compiler runs through `@vitejs/plugin-react`'s `reactCompilerPreset` and `@rolldown/plugin-babel` ([ADR-0003](0003-contracts.md)). With `panicThreshold: 'none'` it skips a function it cannot compile and says nothing, so a component silently loses its memoization.

Switching on a gate that fails on skips showed nine skipped functions in the app (Repo-verified, `vite build` at `e99d309` with the gate wired in):

- Seven were default values in destructuring (`{ a = 1 }`), reported as `Expected object property value to be an LVal, got: AssignmentPattern`. `babel-plugin-react-compiler` 1.0.0, the newest stable release (2025-10-07; later builds are `experimental`, `rc` or `beta` only, Web-verified with `npm view`), depends on `@babel/types` `^7.26.0` and its type declarations import Babel 7 names. Under `@babel/core` 8.1.2 and 8.1.5 the same source is skipped; under `@babel/core` 7.29.17 it compiles (Repo-verified with a probe of both). So the compiler does not support Babel 8, and those components were never compiled.
- One `try` with a `finally` clause (`walking-route.ts`) and one `import()` (`provider.tsx`) are compiler limitations under any Babel.

## Decision

- We will fail `vite build` when the compiler skips any function. `scripts/build/react-compiler-gate.ts` passes a `logger` to the compiler that records every `CompileError`, `CompileSkip` (including a `'use no memo'` opt-out) and `PipelineError`, and its Vite plugin throws at `buildEnd` with each file, line and reason. `panicThreshold` stays `'none'` so one build reports every skip. There is no allowlist.
- We will hold `@babel/core` on 7.x, exact-pinned by Renovate's `rangeStrategy: "pin"`, as a deliberate exception to "latest stable" ([ADR-0004](0004-supply-chain-and-ci-policy.md)): no stable compiler release supports Babel 8. Return to Babel 8 when a stable compiler release supports it (planning#186).
- The `finally` and `import()` move into module-level helpers (`settle` in `walking-route.ts`, `loadAdapter` in `provider.tsx`); behaviour and tests are unchanged.

## Consequences

- Every component and hook is compiled today (zero skips). A new skip fails the build and names the function.
- The first-visit entry grows because more components are memoized (246,855 to 249,426 raw bytes and 78,236 to 79,185 gzip bytes, against the 250,000 / 80,000 budget of [ADR-0029](0029-bundle-budget-model-v2.md)). That leaves 574 raw / 815 gzip bytes of headroom, under the app's 2,500 / 1,000 floor; the CTO accepted it for planning#171, and planning#185 wins the bytes back.
- The gate's event types are written in the gate, not imported from the compiler, so the gate still type-checks when Babel 8 returns.

## Alternatives considered

- Keep Babel 8 and rewrite the seven components without destructuring defaults: works around a toolchain bug in product code; rejected by the CTO.
- An allowlist of known skips: hides the same silent loss the gate exists to show; rejected.
- `panicThreshold: 'all_errors'`: stops at the first failing file and also fails on non-fatal diagnostics; the logger reports all skips in one build.

## Confirmation

`scripts/build/react-compiler-gate.test.ts` (in `bun run check`) proves a conditional hook and a `'use no memo'` opt-out fail the gate and a compliant component passes; `scripts/build/vite-config.test.ts` resolves the real Vite config and proves the gate is wired in (a skipped fixture component fails its `buildEnd`); `bun run build` runs the gate over the real app. The Babel 7 hold is a `.github/renovate.json5` rule (`allowedVersions: "<8"` on `@babel/core`, planning#296), and the planning#296 test in `scripts/policy/renovate-config.test.ts` (in `bun run check`) fails if that rule is removed or loosened, until a stable compiler supports Babel 8.
