# ADR-0015: Shared tsconfig structure

- Status: Accepted
- Date: 2026-11-05

## Context

The repository has one shared compiler policy file, `tsconfig.base.json`, at the root, and a root `tsconfig.json` solution file that references every project. Editors and the type-aware linter need the solution file, and `tsc -b` is the typecheck gate. The three cross-cutting configs (`tsconfig.test.json`, `tsconfig.dom-test.json`, `tsconfig.e2e.json`) span many directories, some outside the bun workspaces. TypeScript never inherits `references`, and `files`, `include` and `exclude` in an extending config replace the base, so a shared file can carry compiler options only.

## Decision

- Keep `tsconfig.base.json` at the root, reached by a relative `extends` from every project config. Do not create a config package (such as `packages/typescript-config`).
- Keep the root `tsconfig.json` as a solution file with `files: []` that references exactly the project configs.
- Keep `tsconfig.test.json`, `tsconfig.dom-test.json` and `tsconfig.e2e.json` at the root; they have no single owner to move next to.
- The base holds `compilerOptions` only.

## Consequences

- No workspace wiring or install step is needed to typecheck; `tsc` works on a fresh checkout before `bun install` (a package-name `extends` fails until the package is installed).
- Turborepo's advice (a tsconfig per package, no project references) is not followed, because the solution file and the cross-cutting projects are deliberate.
- The root keeps five tsconfig files.
- Revisit when the repository needs several presets per runtime (node, dom, worker, bun), when a consumer outside this repository needs the shared options, or when Turborepo or Nx is adopted.

Enforced by: `scripts/policy/tsconfig-projects.test.ts` (every project is referenced from the solution file, extends the root base by a relative path, and the base holds only `compilerOptions`).
