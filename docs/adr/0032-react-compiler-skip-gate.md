# ADR-0032: React Compiler skip gate and the Babel 7 pin

- Status: Accepted
- Date: 2026-12-13

## Context

The React Compiler runs through `@vitejs/plugin-react`'s `reactCompilerPreset` and `@rolldown/plugin-babel`. With `panicThreshold: 'none'` it silently skips a function it cannot compile, so a component loses its memoization without notice. A gate showed nine skipped functions: seven were destructuring defaults that `babel-plugin-react-compiler` 1.0.0, the newest stable release, cannot handle under Babel 8, and two were compiler limits (`try`/`finally` and `import()` inside a component).

## Decision

- `vite build` fails when the compiler skips any function. `scripts/build/react-compiler-gate.ts` passes a `logger` that records every `CompileError`, `CompileSkip` (including a `'use no memo'` opt-out) and `PipelineError`, and its Vite plugin throws at `buildEnd` with file, line and reason. `panicThreshold` stays `'none'` so one build reports every skip. There is no allowlist.
- `@babel/core` is held on 7.x, a deliberate exception to "latest stable" ([ADR-0004](0004-supply-chain-and-ci-policy.md)), by a `.github/renovate.json5` rule (`allowedVersions: "<8"`). Remove the rule and upgrade when a stable compiler release supports Babel 8 (planning#186).
- Code the compiler cannot handle moves into module-level helpers (for example `settle` in `walking-route.ts`, `loadAdapter` in `provider.tsx`).

## Consequences

- Every component and hook is compiled; a new skip fails the build and names the function.
- More memoized components cost a few kilobytes of first-visit JS.
- The gate's event types are written in the gate, not imported from the compiler, so it still type-checks when Babel 8 returns.

Enforced by: `scripts/build/react-compiler-gate.test.ts`, `scripts/build/vite-config.test.ts` (the gate is wired in), `scripts/policy/renovate-config.test.ts` (the Babel 7 hold), `bun run build`.
