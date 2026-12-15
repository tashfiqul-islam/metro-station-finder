# ADR-0002: Runtime topology

- Status: Accepted
- Date: 2026-11-03
- Ticket and specification: METRO-21, `metro-foundation-completion` revision `2026-11-03-r1`

## Current decision (2026-12-14)

Recorded by planning#227. This section restates the decision as the dated amendments below and [ADR-0011](0011-security-headers.md) leave it, in one place. It changes no decision; the accepted text and every amendment are left as written, and where they differ the later dated note wins.

- Web and API run together through `@cloudflare/vite-plugin`: `vite dev`, `vite build` and `vite preview` serve the SPA and run the Worker in workerd from one origin. The Worker package is `apps/api`; `apps/web/vite.config.ts` references its `wrangler.jsonc` through `configPath`, and the plugin supplies the asset directory.
- One Worker serves static assets with `assets.not_found_handling: "single-page-application"` and `assets.run_worker_first: ["/api/*", "/assets/*"]` (METRO-31, ADR-0011). API requests and `/assets/*` reach Worker code, so a missing asset is a 404; every other unknown path returns the SPA shell.
- Build output is `apps/web/dist/client` (assets) and `apps/web/dist/metro_scaffold` (Worker bundle and generated `wrangler.json`).
- API contract: the API has no routes (METRO-93). An unknown `/api/*` returns 404; a method other than GET or HEAD on `/assets/*` returns 405 with `Allow: GET, HEAD`; an unexpected failure returns 500. Every error uses the `{ error: { code, message } }` envelope and never echoes the cause.
- `compatibility_date` is `2026-12-01` (planning#182). It is never newer than the oldest workerd that `bun.lock` installs; `scripts/policy/compatibility-date.test.ts` fails otherwise. Each bump re-reads the compatibility flags that become default in the window.
- The bundle gate measures only the client output in `apps/web/dist/client`; the Worker bundle is not counted. The client limits are those of [ADR-0029](0029-bundle-budget-model-v2.md#current-decision-2026-12-14).

## Context

Before this change the web app and the Worker ran as separate servers (Vite on 5173, a Wrangler Node API on 8787 through the unstable `unstable_startWorker`), with no same-origin integration and no React Fast Refresh. See [ADR-0001](0001-foundation-baseline.md) and the [METRO-21 evidence](https://github.com/tashfiqul-islam/metro-station-finder/blob/docs-archive-2026-12/docs/evidence/metro-foundation-dev-runtime.md). `@cloudflare/vite-plugin` 1.66.0 and `@vitejs/plugin-react` 6.1.2 both declare Vite 8 support in their peer dependencies (Repo-verified, registry), matching the pinned Vite 8.3.5.

> Amendment 2026-11-05 (METRO-31): `run_worker_first` is now `["/api/*", "/assets/*"]`, so `/assets/*` requests also reach Worker code (a missing asset becomes a 404 instead of the SPA shell). The Decision text below is left as written. See [ADR-0011](0011-security-headers.md).

## Decision

- We will run web and API together through `@cloudflare/vite-plugin`: `vite dev`, `vite build` and `vite preview` serve the SPA and execute the Worker in workerd from one origin. `unstable_startWorker` and the custom launcher scripts are removed.
- One Worker serves static assets. `assets.not_found_handling` is `single-page-application` and `assets.run_worker_first` is `["/api/*"]`, so only API requests reach Worker code; every other unknown path returns the SPA shell.
- The Worker package stays `apps/api`. Its `wrangler.jsonc` is referenced from `apps/web/vite.config.ts` through `configPath: "../api/wrangler.jsonc"`. The plugin supplies the asset directory (the client build output), so the config has no `assets.directory`.
- Build output: `apps/web/dist/client` (assets) and `apps/web/dist/metro_scaffold` (Worker bundle and generated `wrangler.json`). The Wrangler dry run in `apps/api` targets that generated configuration. Dry-run result: 66.17 KiB / gzip 17.91 KiB total upload, nothing uploaded.
- API contract (updated by METRO-93, which removed the only route: the API has no routes): unknown `/api/*` returns 404; non-GET/HEAD on `/assets/*` returns 405 with `Allow: GET, HEAD`; unexpected failures return 500; all errors use the `{ error: { code, message } }` envelope and never echo the cause.
- `compatibility_date` is `2026-10-30`, the newest date the pinned workerd supports. `2026-11-02` made workerd refuse to start.
- The bundle gate measures `apps/web/dist/client`, the same client JS/CSS it always measured. The Worker bundle is a separate artifact and is not counted against the client budget (250000 raw / 80000 gzip, unchanged).

## Consequences

- One command, one origin, real workerd in dev and preview, Fast Refresh with the React plugin.
- Worker and web builds are coupled through the web Vite config; upgrades of Vite, the plugin and Wrangler move together and need dev, preview smoke and dry-run rechecks.
- The compatibility date must be raised only with a workerd that supports it.
- The plugin writes build output below `apps/web`, not `apps/api/dist`; documentation and scripts follow the generated configuration path.

## Alternatives considered

- Keep two servers and add a dev proxy: no workerd parity in the web server and the unstable API stays.
- Move the Worker configuration into `apps/web`: couples the Worker package to the SPA package without a benefit now.
- Run the Worker first for every path: spends Worker invocations on static assets.

## Confirmation

- Layering: `apps-never-import-each-other` in `.dependency-cruiser.mts`, proven red by `scripts/policy/layering.test.ts`, run by `bun run imports:check`.
- Runtime shape: `apps/api/src/index.test.ts` (route contract), `e2e/` smoke against `vite preview` in workerd, and `bun run bundle:check` (client budget, CI build job; not in `check`). Wrangler and dev-server behaviour have no dedicated test; the compatibility date has `scripts/policy/compatibility-date.test.ts` (amendment below).

## Amendment 2026-12-13 (planning#182): compatibility date 2026-12-01

`compatibility_date` moves from `2026-10-30` to `2026-12-01`, the build date of the oldest workerd that `bun.lock` installs (1.20261201.1, nested under the Cloudflare Vite plugin's wrangler; wrangler and the Vitest plugin resolve 1.20261207.1). It supersedes only the sentence "`compatibility_date` is `2026-10-30`" above. A policy test now fails when the date is newer than the oldest installed workerd, the case that crashed the plugin on `2026-11-02`. The nine flags that become default in that window were read from Cloudflare's compatibility-flags source (Web-verified 2026-12-13); none changes a behaviour this Worker relies on, and the flag table is in the pull request that made the change. Re-do that review at the next bump.
