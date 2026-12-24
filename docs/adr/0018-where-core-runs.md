# ADR-0018: Where the domain core runs

- Status: Accepted
- Date: 2026-11-06

## Context

The nearest station must be chosen in the browser, so the position never reaches our server ([ADR-0009](0009-maps-provider-design.md)), and fares must work with no map loaded. Core is small and pure. The app gives information only; the owner has ruled out ticketing and payments.

## Decision

- `@metro/core` runs in the browser for station search, the nearest station and fares. No API route repeats those computations. The Worker uses core only to send other spellings of a station's page to its real address.
- The dataset ships inside the web app as part of core and is reached only through `packages/core/src/index.ts`.
- `apps/api` keeps what needs a server: error envelopes, security headers, logs, and any later feature that needs a secret or shared state.
- The authority for fares is the DTCA notice of 8 September 2022. Fares are shown with the notice date and the date the table was last checked ([evidence](../evidence/dhaka-mrt-line-6.md)).

## Consequences

- Stations and fares need no network and work offline ([ADR-0024](0024-offline-app-shell.md)).
- A fare correction needs a deploy and reaches an open tab only on reload.
- Revisit when fares or stations change so often that open tabs show wrong ones, or when another client cannot run core.

Enforced by: the `web-imports-core-public-entry-only` rule in `.dependency-cruiser.mts`.
