# ADR-0015: Shared tsconfig structure

- Status: Accepted
- Date: 2026-11-05

## Context

Editors, the type-aware linter and `tsc -b` need one file that names every project. Some projects, such as the browser tests, span folders outside any package.

## Decision

- `tsconfig.base.json` at the root holds shared `compilerOptions` only. Every project extends it by a relative path. There is no config package.
- The root `tsconfig.json` has `files: []` and references every project.
- `tsconfig.test.json`, `tsconfig.dom-test.json`, `tsconfig.e2e.json` and `tsconfig.package-test.json` stay at the root, because no single package owns them.

## Consequences

- Type checking needs no workspace wiring.
- Revisit when a consumer outside this repository needs the shared options.

Enforced by: `bun run typecheck`.
