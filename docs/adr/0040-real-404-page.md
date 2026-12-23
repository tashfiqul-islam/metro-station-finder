# ADR-0040: A real 404 page for unknown page paths

- Status: Accepted
- Date: 2026-12-22
- Amends: ADR-0002 (`not_found_handling` and `run_worker_first`)

## Context

Ticket [metro-station-finder/planning#324](https://github.com/metro-station-finder/planning/issues/324), with the owner's 404 design (claude.ai artifact "Page not found", 2026-12-21). Every path that matched no file got `index.html` with a 200 (`not_found_handling: "single-page-application"`, ADR-0002), so a mistyped or old link drew the home screen: a soft 404 (Lighthouse mobile 94, LCP 3.1 s at `2cf256a`). Every route, station page and fare pair page is now its own prerendered file (ADR-0037), so the SPA fallback answers only paths the app has no page for. Two subtrees still need the app at such a path: `/station/<id>` for a station the line lacks (the app moves to the picker, planning#305) and `/fare/<from>/<to>` with an unknown end (the app says which end, planning#303).

Context7-verified (Cloudflare Workers static assets, 2026-12-22): with `not_found_handling: "404-page"` a request that matches no file gets the nearest `404.html` with a 404 status. Repo-verified (`vite preview` with `@cloudflare/vite-plugin` 1.72.3): `/deep/link` gets `404.html`, `/station/nowhere` gets `station/404.html`, both 404 and both with the `_headers` rules; `/404.html` redirects to `/404`, which answers 200.

## Decision

- `apps/api/wrangler.jsonc` sets `not_found_handling` to `"404-page"`. `/api/*` keeps its JSON 404 and `/assets/*` and `/sw.js` their JSON 404. `run_worker_first` also has `/station/*/*` and `/fare/*/*/*`: the Worker passes a page's own shape (a trailing slash included) to the assets and answers any deeper path with the assets' `/404` and a 404 status, keeping its headers.
- The build (`scripts/build/not-found-page.ts`, after the prerender) writes `404.html`, the owner's design, from `apps/web/src/not-found/not-found.html`, and copies the prerendered `station.html` and `fare.html` to `station/404.html` and `fare/404.html`, so the app answers those subtrees as before, now with a 404, and the page first paints that route's screen.
- The 404 page loads none of the app. Its stylesheet (fonts, `tokens.css`, `tokens-scene.css`, `base.css`, the page) and its classic script (`src/not-found/page.ts`: the narrow crop of the scene and "Go back") are a separate Vite build, like the offline worker's, so the app's chunks, manifest, code-splitting groups and first visit do not change. The font keeps the app's file name. There is no inline script or style.
- `bundle:check` fails when the build has no `404.html`; the page's script is a `.js` file of the build, so the total JS budget (planning#321) counts it. It is never on the first visit. The offline shell never precaches the 404 pages or their files; offline, an unknown path still gets `/`.

Rejected:

- Keep the SPA fallback and draw a 404 screen in the app: still a 200, and it loads the whole app for a dead link.
- Route unknown paths through the Worker to set the status: every page request would invoke the Worker (cost, latency) for what the asset platform does.
- Make the 404 page a second Vite HTML entry of the app's build: it joins the app's manifest and its `$initial` code-splitting group, and the prerender and the bundle gate assume one entry.
- Copy the home page to every unknown path with a 404 status: still the soft 404's content.

## Consequences

- An unknown page path is an honest 404 with a page that loads about 15 KB (4.6 KB gzip) of its own CSS and JS and the shared font.
- `/station/<unknown>` and `/fare/<unknown>/<x>` now answer 404 with the app; browsers log the 404 to the console, so the e2e tests that load them allow exactly that line (`NOT_FOUND_DOCUMENT` in `e2e/fixtures.ts`).
- A new top-level route needs its own prerendered page (it has one through ADR-0037); a client-only path outside `station/` and `fare/` would now be a 404.
- `/404` answers 200 with the 404 page (Cloudflare serves the file at its own path); no link makes it.
- Of the page paths, only those deeper than a station or fare pair page invoke the Worker.

Enforced by: `e2e/not-found.e2e.ts` (status 404, the heading, both themes, the saved theme, reduced motion, keyboard, axe, "Go back", what the page loads, the API and subtree answers); `scripts/build/not-found-page.test.ts`; `apps/web/src/not-found/page.test.ts`; `scripts/build/sw-plugin.test.ts`; `scripts/gates/bundle-budget.test.ts` (the 404 page must exist).

## Amendments

- 2026-12-23, planning#335: a path deeper than any page under `station/` or `fare/` (`/fare/a/b/c`) got that route's page as its nearest `404.html` and drew Nearby at the bad URL; `run_worker_first` gained `/station/*/*` and `/fare/*/*/*`.
- 2026-12-23, planning#348: `/station/*` with a `!/station/<id>` exception per station replaces `/station/*/*`, and each `/fare/<id>/<id>` goes to the Worker. A deeper path still gets the 404 page; `/station/` and a page's own shape still go to the assets; another spelling of a station's page and a same-station pair get a 301 to the canonical URL instead of the route's 404.
