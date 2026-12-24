# Architecture

Read when: changing packages, imports, providers, workspace names or structure, or recording a decision.

## Rules

- `packages/core` imports only core. `packages/contracts` imports only core and Valibot. `apps/web` and `apps/api` never import each other. The web app imports contracts as types only, so Valibot stays out of the browser. Every package is reached only through its `index.ts`.
- Core is pure: no dependencies, no I/O, no framework, runtime or browser globals.
- The one adapter is `apps/web/src/adapters/maps`, the only code that imports a Google Maps library or uses `google.maps`. Create no other port or adapter on speculation. An API client uses plain `fetch` with a contract schema.
- A REST or OpenAPI layer, a database or native UI needs a new ADR and explicit scope. Station and fare data stay versioned.
- Packages are named `@metro/<one-word-noun>`. A two-word name means two jobs: split it. A new package needs a role and a second consumer. Renaming one needs an ADR.
- Before a package, import or provider change, name the boundaries, the lockfile versions and the ADRs it affects. Record a material decision as a new ADR from the [template](../adr/0000-template.md) first. Never invent an ADR link.

## Enforced by

- `bun run imports:check` (`.dependency-cruiser.mts`): cycles, unresolved imports and every import rule above. Fix the import, not the rule.
- `.oxlintrc.json`: no `google.maps` or `window.google` outside the adapter (`scripts/gates/google-global.test.ts` proves it), and no runtime or browser globals in core.

## Read more

- [ARCHITECTURE.md](../../ARCHITECTURE.md), [ADR-0002](../adr/0002-runtime-topology.md), [ADR-0018](../adr/0018-where-core-runs.md), [local workspace](../development.md).
