# ADR-0002: Runtime topology

- Status: Accepted
- Date: 2026-11-03

## Context

The app needs one origin, the real Workers runtime in development and preview, and one thing to deploy.

## Decision

- One Cloudflare Worker serves the web app's files and the API. `@cloudflare/vite-plugin` runs both together in `vite dev`, `vite build` and `vite preview`.
- The Worker is `apps/api`; `apps/web/vite.config.ts` points at `apps/api/wrangler.jsonc`. The build writes `apps/web/dist/client` (files) and `apps/web/dist/metro_station_finder` (Worker).
- Files are served without the Worker, except the paths in `run_worker_first`: the API, `/assets/*` and `/sw.js` (a missing one is a JSON 404, [ADR-0011](0011-security-headers.md)), other spellings of a station's page, a fare from a station to itself, and paths deeper than a station or fare page ([ADR-0040](0040-real-404-page.md)).
- The API has one route, `POST /api/vitals` ([ADR-0019](0019-telemetry-endpoint.md)).
- `compatibility_date` is never newer than the oldest workerd that `bun.lock` installs. Each bump re-reads the flags that become default in between.
- `@cloudflare/vite-plugin` stays on 1.x. Version 2 cannot be deployed with Wrangler and needs a new dependency (`cf`), so moving needs the owner's approval and a change to both deploy jobs.

## Consequences

- One command, one origin and Fast Refresh in development.
- Vite, the plugin and Wrangler move together and need the preview smoke rechecked.

Enforced by: the plugin hold in `.github/renovate.json5`, `apps-never-import-each-other` in `.dependency-cruiser.mts`, `scripts/gates/worker-first-pages.test.ts` and the `e2e/` journeys against `vite preview`.
