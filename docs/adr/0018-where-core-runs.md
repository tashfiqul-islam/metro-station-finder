# ADR-0018: Where the domain core runs

- Status: Accepted
- Date: 2026-11-06

## Context

[ADR-0009](0009-maps-provider-design.md) requires that the nearest station is chosen in the browser, that the rider's position never reaches our server, and that fares and station lists work with no map script loaded. A layering rule that let the web app import only types from `@metro/core` contradicted it. `@metro/core` is pure, dependency-free and small (the whole public surface plus the dataset is about 2 KB gzip), and the SPA and the Worker deploy atomically from one commit. The owner ruled out ticketing and payments for good, so the app is information-only.

## Decision

- `@metro/core` runs in the browser for station search, the nearest-station rule and fare lookup. No API route repeats those computations.
- The dataset ships inside the web bundle as part of core, reached only through core's public entry (`packages/core/src/index.ts`).
- `apps/api` keeps what needs a server: the error envelope and security headers, observability, and any later feature that needs a secret, shared state or an authority we do not have.
- What [ADR-0003](0003-contracts.md) says still holds: contracts govern everything that crosses the wire, web imports no API code, and the page validates every API response.
- Maps, Places and Routes stay in the browser with the referrer-restricted keys of ADR-0009.
- The fares' authority is the DTCA notice of 2022-09-08; the dataset is the app's single versioned copy. The page shows one line with the notice date and the date the table was last checked. Provenance: publisher DMTCL, authority DTCA, first service 2022-12-28, no stated effective date ([dhaka-mrt-line-6](../evidence/dhaka-mrt-line-6.md)).

## Consequences

- Nearest-station and fare answers need no network and no Worker request, and the offline shell of [ADR-0024](0024-offline-app-shell.md) can serve them.
- A fare correction needs a deploy and reaches an open tab only on reload, so the dataset dates stay visible.
- Nobody checks a fare against a server; the domain runs in every browser engine riders use, so tests prove it there.
- Revisit through a new ADR when: a second consumer cannot run core; the bundle runs short of its limits ([ADR-0035](0035-bundle-limits-from-a-performance-target.md)); fares or stations change often enough that stale tabs show wrong fares (then fares through the API come first); Routes rejects a browser key; or nearest selection differs between browsers.

Enforced by: `.dependency-cruiser.mts` rule `web-imports-core-public-entry-only`, run by `bun run imports:check`.

## Amendments

- 2026-12-23, planning#348: the API imports `@metro/core`'s public entry only for the station list, to send other spellings of a station's page to its canonical URL. It repeats no computation the browser does.
