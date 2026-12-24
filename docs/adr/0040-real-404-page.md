# ADR-0040: A real 404 page for unknown page paths

- Status: Accepted
- Date: 2026-12-22

## Context

Every page of the app is its own file, so a path that matches no file is a mistake or an old link. Answering it with the home screen and a 200 misleads riders and search engines.

## Decision

- `apps/api/wrangler.jsonc` sets `not_found_handling` to `"404-page"`: an unknown path gets the nearest `404.html` with a 404 status.
- The build writes `404.html` from `apps/web/src/not-found/`. It loads none of the app, only its own small stylesheet and script and the shared font.
- Under `/station/` and `/fare/` the 404 file is a copy of that screen, so the app can say which station it does not know, still with a 404 status.
- A path deeper than a station or fare page gets the 404 page from the Worker.
- Another spelling of a station's page (name, alias or any case), and a fare from a station to itself, get a 301 to the right address.

## Consequences

- Only odd station and fare paths invoke the Worker; ordinary pages stay plain files.
- A new route must have its own prerendered page ([ADR-0037](0037-prerender-home-screen-and-hydrate.md)), or its path is a 404.
- The station list in `run_worker_first` must match the dataset.

Enforced by: `e2e/not-found.e2e.ts`, `scripts/build/not-found-page.test.ts`, `apps/api/src/page-redirect.test.ts`, `scripts/gates/worker-first-pages.test.ts` and `bun run bundle:check`.
