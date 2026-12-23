# Architecture

This is a map of Metro Station Finder for people and agents who are new to the code. It says where things are,
how they connect and what must never happen. It names files, folders and types instead of linking them, because
names survive a move and a link does not: search for the name. The reasons behind each choice are in the
[architecture decision records](docs/adr/), linked where they apply. Domain words such as station, alias and
unknown fare mean what the [glossary](docs/product/glossary.md) says.

Revisit this file when the shape of the code changes, not on every change. If it disagrees with the code, the
code is right and this file needs a fix in the same pull request.

## Bird's-eye view

The app answers two questions about Dhaka MRT Line 6: which station is nearest to a place, and what the ride
between two stations costs. Both answers come from a versioned dataset of 16 stations and a 16 by 16 fare table
that ships inside the page, so they are computed in the browser and keep working offline
([ADR-0018](docs/adr/0018-where-core-runs.md), [ADR-0024](docs/adr/0024-offline-app-shell.md)).

There is one deployable unit: a Cloudflare Worker. It serves the built single-page app as static assets and has
one API route, `POST /api/vitals`, which takes anonymous web-vitals measurements
([ADR-0002](docs/adr/0002-runtime-topology.md), [ADR-0019](docs/adr/0019-telemetry-endpoint.md)). The things that
need a map, place search and walking routes, use Google Maps Platform, called from the browser and never through
the Worker ([ADR-0009](docs/adr/0009-maps-provider-design.md)).

```mermaid
flowchart LR
  subgraph browser["Your browser"]
    web["apps/web: React app"]
    core["@metro/core: stations, fares, nearest station"]
    maps["apps/web adapters/maps"]
    sw["offline service worker"]
  end
  google["Google Maps Platform: Maps, Places, Routes"]
  subgraph cloudflare["Cloudflare"]
    worker["Worker: apps/api, Hono"]
    assets["static assets"]
  end
  web --> core
  web --> maps
  sw -. "caches the app files" .-> web
  maps -- "position, place searches" --> google
  assets -- "app files" --> web
  web -- "web vitals only" --> worker
```

The diagram's one rule: the arrow from the browser to Google is the only path the user's position takes.

## Codemap

The workspace has four packages. The allowed imports run one way: `apps/web` to `@metro/core` and
`@metro/contracts`, `apps/api` to `@metro/contracts` and `@metro/core`, `@metro/contracts` to `@metro/core`.
Each package is reached only through its `index.ts`.

### `packages/core` (`@metro/core`)

The domain, in plain TypeScript with no dependencies.

- `stations/`: the `Station` and `StationId` types, the dataset `baselineDataset` and its sources
  `datasetProvenance` (`dataset.ts`), `validateDataset`, `findNearestStation` and `rankNearest`.
- `fares/`: the `FareTable`, `Fare` and `FareResult` types and `findFare`, which returns a fare or an explicit
  `UnknownFare`, never a made-up zero. The fare amounts themselves are data and live in `stations/dataset.ts`.
- `geo/`: coordinates, straight-line distance and walking pace.

### `packages/contracts` (`@metro/contracts`)

Valibot schemas for every shape that crosses the network: `errorEnvelopeSchema` and `webVitalPayloadSchema`, with
`parseErrorEnvelope`, `parseWebVitalPayload` and `isWebVitalPayload`. All objects are strict, so an unknown field
is an error ([ADR-0003](docs/adr/0003-contracts.md)).

### `apps/web` (`@metro/web`)

The React app, built with Vite.

- `main.tsx` starts and hydrates the app. `routes.tsx` is the route table (`routes`, `defineRoute`,
  `parseSearch`): Nearby at `/`, Route and fare at `/fare`, Line at `/line`, Settings at `/settings`, Station
  detail at `/station` and Terms and privacy at `/terms`, each station at its own `/station/<id>` and each fare pair at `/fare/<from>/<to>` (`navigation.tsx` reads both as the route's query). `AppRoutes.tsx` draws the current screen and keeps visited ones alive.
- `features/`: one folder per screen or part of one: `nearby`, `nearest-station`, `place-search`,
  `station-picker`, `fare`, `line`, `station`, `settings` and `terms`.
- `shell/`: the frame every screen shares: `AppShell`, the map layer in `shell/map`, the command palette in
  `shell/palette`, the section navigation and toasts ([ADR-0028](docs/adr/0028-screen-composition.md),
  [ADR-0030](docs/adr/0030-persistent-map-layer-and-app-maps-provider.md),
  [ADR-0034](docs/adr/0034-command-palette.md)).
- `adapters/maps/`: the one adapter, and the only code that talks to Google: `MapsProvider`, the loader, place
  search, routes and the map style.
- `theme/`, `styles/` (`tokens.css` holds the design tokens) and `icons/`
  ([ADR-0021](docs/adr/0021-design-foundation-styling.md)).
- `sw/`: the offline service worker. `vitals-report.ts` sends web vitals. `privacy.ts` holds
  `looksLikePosition`. `report-error.ts` and `error-boundary.tsx` handle render errors.
- `brand/` holds the logo masters and `public/` the generated icons, manifest and `_headers`.

### `apps/api` (`@metro/api`)

The Worker. `app.ts` builds the Hono app in `createApp`: security headers, the request id, one log line per
request through the `LogLine` type, the origin check and rate limit on `POST /api/vitals` (route in `vitals.ts`),
the asset guard and the error envelope. `index.ts` exports the app. `wrangler.jsonc` configures the assets,
observability and the `VITALS_RATE_LIMITER` binding.

### Around the packages

- `e2e/`: Playwright journeys with keyboard and axe checks against the built app.
- `scripts/gates/`: the repository gates that `bun run check` runs, each with its test. `scripts/build/`: brand assets, the Maps key check, the
  service-worker build. `scripts/release/` and `scripts/ci/`: deploy and CI helpers.
- `.dependency-cruiser.mts`: the import rules. `.github/workflows/`: CI and deploy.

## Invariants

Most are absences: things that must never appear, because nothing in the running app would notice them.

- **The user's position never reaches the Worker.** It is not stored, logged or put in a URL; the route table
  refuses a query value that looks like a position ([ADR-0009](docs/adr/0009-maps-provider-design.md)).
- **Google loads only on a route that opts in** (Nearby): when the app opens there, after the window's load event
  (planning#353, owner decision), or on Data Saver or 2G when the visitor asks. If the app opens offline on Nearby,
  Google loads once the connection returns. Fare, Line, Settings, Station and Terms and privacy never load it ([ADR-0009](docs/adr/0009-maps-provider-design.md)).
- **Nothing outside `apps/web/src/adapters/maps` imports a Google Maps library** or uses `google.maps`.
- **`@metro/core` has no dependencies, no I/O and no browser or runtime globals.**
- **`apps/web` and `apps/api` never import each other**, and no package is reached except through its
  `index.ts`.
- **`apps/web` never imports `@metro/contracts` at run time**, only its types, so Valibot never ships to the
  browser.
- **`shell/` never imports `features/`**, so no shell chunk carries a screen
  ([ADR-0035](docs/adr/0035-bundle-limits-from-a-performance-target.md)).
- **The Worker has no database and no user state.** Its rate limiter is keyed by the route, never by a client.
- **No log line holds a raw path, query string, header, body or error message**, and no error response echoes its
  cause. The UI never shows `error.message` or a stack; a render error is reported by its built-in class name only.
- **No key or secret is in the repository.** The Maps key is public build-time configuration, protected by its
  referrer and API restrictions and daily quotas.

Checked by: `bun run imports:check` (dependency-cruiser); the core rules in `.oxlintrc.json`;
the Google-global rules in `.oxlintrc.json` and `scripts/gates/google-global.test.ts`; the secrets scan.

## Cross-cutting concerns

**Privacy.** The user's position is asked for only when they press Use my location, is used in the browser to
find the nearest station, and goes to Google only to plan the walk. Only station ids and Google Place IDs may be
stored ([ADR-0009](docs/adr/0009-maps-provider-design.md)).

**Errors.** Every `/api/*` failure returns the `{ error: { code, message } }` envelope with a fixed code and never
the cause ([ADR-0013](docs/adr/0013-api-error-format.md)). In the browser a failed provider shows a visible state,
such as the schematic line map when Google is unavailable, and stations and fares keep working.

**Observability.** Every `/api/*` response carries `x-request-id`, and each request writes one JSON line that
Workers Observability collects; the `LogLine` type is the allow-list of what can be logged. Telemetry is web vitals
only: five fields, no URL, user agent or position ([ADR-0019](docs/adr/0019-telemetry-endpoint.md)). There is no
tracing and no third-party analytics.

**Security headers.** `public/_headers` sets the page's CSP and security headers, and the Worker sends the same
security headers on its own responses ([ADR-0011](docs/adr/0011-security-headers.md)).

**Testing seams.** Bun runs the script tests, Vitest runs core and contracts in Node, the Worker in workerd and the
web app in happy-dom, and Playwright runs the browser journeys
([ADR-0016](docs/adr/0016-test-runner.md),
[ADR-0017](docs/adr/0017-browser-test-tool.md)). The seams are explicit: `createApp` takes a logger and extra
routes, `MapsProvider` takes a key and loader fakes, and the browser journeys stub Google so no automated run
reaches it. Coverage floors are in [ADR-0033](docs/adr/0033-coverage-domain-full-floor-elsewhere.md).

**Performance budgets.** `bun run bundle:check` holds the first-visit JS and the total JS to two budgets; the
first-visit one comes from a 2,500 ms LCP on a slow 4G phone
([ADR-0035](docs/adr/0035-bundle-limits-from-a-performance-target.md), planning#321). Screens load lazily
([ADR-0022](docs/adr/0022-nearby-screen-one-lazy-boundary.md)), and `/` is prerendered and hydrated
([ADR-0037](docs/adr/0037-prerender-home-screen-and-hydrate.md)). Supported browsers are in
[ADR-0031](docs/adr/0031-browser-support-matrix.md).

**Deployment.** Each same-repository pull request gets its own preview Worker
([ADR-0006](docs/adr/0006-cloudflare-preview.md)). Production deploys from a `vX.Y.Z` tag on `main`, after the
owner approves it: the new version is staged, smoke-tested, moved to all traffic and rolled back on a failed check
([ADR-0012](docs/adr/0012-production-deploy.md), [ADR-0027](docs/adr/0027-github-native-releases.md)). The app
has not been deployed to production yet.

**Data.** Station and fare data are versioned in `dataset.ts`, and every change cites its source; the current
sources are in [the data evidence](docs/evidence/dhaka-mrt-line-6.md).
