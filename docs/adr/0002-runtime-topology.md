# ADR-0002: Runtime topology

- Status: Accepted
- Date: 2026-11-03
- Amended by: ADR-0040 (unknown paths get a 404 page)

## Context

The web app and the Worker used to run as two servers on two ports, through an unstable Wrangler API, with no shared origin and no React Fast Refresh. The app needs one origin, real workerd in development and preview, and one deployable unit.

## Decision

- Web and API run together through `@cloudflare/vite-plugin`: `vite dev`, `vite build` and `vite preview` serve the SPA and run the Worker in workerd from one origin.
- The Worker package is `apps/api`. `apps/web/vite.config.ts` references `apps/api/wrangler.jsonc` through `configPath`, and the plugin supplies the asset directory.
- One Worker serves the static assets with `assets.not_found_handling: "404-page"` and `assets.run_worker_first: ["/api/*", "/assets/*", "/sw.js", "/station/*/*", "/fare/*/*/*"]` ([ADR-0011](0011-security-headers.md), [ADR-0024](0024-offline-app-shell.md)). A missing asset or service worker is a JSON 404; any other unknown path gets the nearest `404.html` with a 404, and a path deeper than a station's or fare pair's page gets the 404 page from the Worker ([ADR-0040](0040-real-404-page.md)).
- Build output is `apps/web/dist/client` (assets) and `apps/web/dist/metro_station_finder` (Worker bundle and generated `wrangler.json`).
- The API has one route, `POST /api/vitals` ([ADR-0019](0019-telemetry-endpoint.md)). An unknown `/api/*` returns 404, a method other than GET or HEAD on a Worker-first asset path returns 405 with `Allow: GET, HEAD`, and an unexpected failure returns 500. Every error uses the envelope of [ADR-0013](0013-api-error-format.md) and never echoes the cause.
- `compatibility_date` is `2026-12-01`. It is never newer than the oldest workerd that `bun.lock` installs. Each bump re-reads the compatibility flags that become default in the window.
- The bundle gate measures only `apps/web/dist/client`; the Worker bundle is not counted. The limits are those of [ADR-0035](0035-bundle-limits-from-a-performance-target.md).
- `@cloudflare/vite-plugin` stays on 1.x. Version 2 reads only `cloudflare.config.ts`, ignores `configPath`, writes its output elsewhere and cannot be deployed with Wrangler. Moving needs a new dependency (`cf`) and changes to the credentialed deploy jobs, so it needs the owner's approval first.

## Consequences

- One command, one origin, real workerd and Fast Refresh.
- Vite, the plugin and Wrangler upgrades move together and need dev, preview smoke and dry-run rechecks.
- The compatibility date can rise only with a workerd that supports it.
- The Renovate rule `allowedVersions: "<2"` for the plugin is removed in the ticket that approves `cf` and moves the deploys.

Enforced by: the plugin hold in `.github/renovate.json5`, `apps-never-import-each-other` in `.dependency-cruiser.mts`, `apps/api/src/index.test.ts`, the `e2e/` smoke against `vite preview`, and `bun run bundle:check`.

## Amendments

- 2026-12-22, planning#324: `not_found_handling` is `"404-page"`, not `"single-page-application"` ([ADR-0040](0040-real-404-page.md)).
- 2026-12-23, planning#335: `run_worker_first` gained `/station/*/*` and `/fare/*/*/*`.
- 2026-12-23, planning#348: `/station/*` (which spans segments, so it replaces `/station/*/*`) with a `!/station/<id>` exception per station, and `/fare/<id>/<id>` per station. The Worker sends another spelling of a station's page (name, alias, any case) and a same-station pair to the canonical URL with a 301; each station's own page stays asset-first.
