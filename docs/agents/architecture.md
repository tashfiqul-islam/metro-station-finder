# Architecture

Read when: changing packages, imports, providers, workspace names or structure, or recording a decision.

## Rules

- Layers: `packages/core` imports only core. `packages/contracts` imports only core and Valibot. `apps/web` and `apps/api` never import each other. Web runs core only through `packages/core/src/index.ts`, and imports contracts as types only, so Valibot stays out of the browser. Packages are reached only through their `index.ts`.
- Core is pure: no dependencies, no I/O, no framework, runtime or browser globals.
- Create no speculative ports or adapters. The one adapter is `apps/web/src/adapters/maps`, the only code that imports a Google Maps library or uses `google.maps` ([golden path](golden-path.md)). API clients use plain `fetch` with contract schemas; a REST or OpenAPI layer, a database or native UI needs a new ADR and explicit scope. Version station and fare data.
- Package names are `@metro/<one-word-noun>` (`core`, `contracts`, `web`, `api`; root `metro-workspace`). A two-word name means two jobs: split it. A new package needs a role and a second consumer. Rename only with an ADR.
- Before a package, import or provider change, name the affected boundaries, the lockfile versions and the ADRs that apply. Record a material decision as a new ADR from the [template](../adr/0000-template.md) first. Never invent ADR links.

## Enforced by

- `bun run imports:check` (dependency-cruiser, `.dependency-cruiser.mts`): cycles, unresolved imports and every layering rule above, including `maps-library-only-in-maps-adapter`, `shell-never-imports-features` and `web-imports-contracts-as-types-only`. Fix the import, not the rule.
- `.oxlintrc.json` `no-restricted-globals` and `no-restricted-properties` on `apps/web/src/**`: the ambient `google.maps` global (or `window.google`) outside the adapter; `scripts/gates/google-global.test.ts` proves them and scans every source tree for the type-only form.
- Core purity: no DOM lib in core's type projects, `no-restricted-globals` and `import/no-dynamic-require` in `.oxlintrc.json`.

## Read more

- [ADR-0002](../adr/0002-runtime-topology.md), [ADR-0003](../adr/0003-contracts.md), [ADR-0018](../adr/0018-where-core-runs.md), [workspace facts](../development.md).
