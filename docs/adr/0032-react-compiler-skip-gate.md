# ADR-0032: The build fails when the React Compiler skips a function

- Status: Accepted
- Date: 2026-12-13

## Context

The React Compiler silently skips a function it cannot compile, so a component loses its memoization and nobody notices. Its current stable release skips common code under Babel 8.

## Decision

- `vite build` fails when the compiler skips any function and names the file, line and reason (`scripts/build/react-compiler-gate.ts`). There is no allowlist.
- `@babel/core` is held on 7.x in `.github/renovate.json5`, an exception to "newest stable" ([ADR-0004](0004-supply-chain-and-ci-policy.md)). Remove the hold when a stable compiler release supports Babel 8.
- Code the compiler cannot handle moves into a helper outside the component.

## Consequences

- Every component and hook is compiled.
- plugin-react, the Babel plugin and `@babel/core` must be upgraded together.

Enforced by: `scripts/build/react-compiler-gate.test.ts`, `scripts/build/vite-config.test.ts` and `bun run build`.
