# ADR-0037: Prerender the home screen at build time and hydrate it

- Status: Accepted
- Date: 2026-12-15
- Ticket and specification: metro-station-finder/planning#244, no separate specification. Amends [ADR-0036](0036-slow-4g-lcp-home-screen-preload.md) (its "Static HTML for the LCP text: not done"), the METRO-44 control in `e2e/web-vitals-lab.e2e.ts` ([evidence](../evidence/metro-44c.md)), [ADR-0024](0024-offline-app-shell.md) (offline pages) and [ADR-0021](0021-design-foundation-styling.md) (theme button icon), and lowers ADR-0036's throttled tripwire to the 2,500 ms target. No bundle limit changes.

## Context

After PR #250 and PR #253 the hosted lab median on Lighthouse's DevTools Slow 4G preset (562.5 ms, 1,474.56 Kbps, 4x CPU; ADR-0036) was about 3,256 ms. The first paint of `/` waited for the entry, the route table and the home screen to download and run. A throwaway prerender of the first screen painted at about 1.7 s, but it was dropped. It conflicted with three things, and with `createRoot` React's larger replacement element produced a later LCP entry (planning#244 comment). Each conflict, and its cause:

1. **The METRO-44 control** (`e2e/web-vitals-lab.e2e.ts`) delays `assets/index-*.js` by 3 s and expects LCP above 2,500 ms. Cause: its premise was "the main script gates the first paint". With the first screen in the HTML that premise is false, so the control can no longer fail the page. The control's intent, "a late first paint is reported as an LCP failure", is still right.
2. **The first-visit CSS limit** (20,000 raw, about 500 bytes free). Cause, Inferred from the numbers: prerendered markup must paint styled, so the home screen's stylesheets must block the first paint. Moving them into the entry would put their 19,714 raw bytes into first-visit CSS (Repo-verified, this build). Repo-verified: the gate's `htmlPreloads` also did not read `<link rel="stylesheet">`. A stylesheet linked from the HTML outside the entry would have counted in no bucket.
3. **`e2e/stylesheets.ts`**. Cause: its rule "the HTML links exactly the entry's CSS" read `/` for every page. It assumed one HTML for every path, so the home screen's stylesheets in `index.html` fail it. A single `index.html` with the home screen's markup and stylesheets would also paint the home screen on a deep link (`/fare` is the SPA fallback).
4. **Found in this work: first-visit JS** (79,970 of 80,000 gzip before). Repo-verified: `hydrateRoot` adds about 670 raw bytes of `react-dom` to the entry. Since PR #253 any `codeSplitting` group had also split React's runtime and `privacy.ts` into two small first-visit chunks, about 450 gzip bytes of split cost (ADR-0036 amendment).

Context7-verified (react.dev, 2026-12-15): `prerender` and `renderToString` produce HTML that `hydrateRoot` adopts. During hydration `useSyncExternalStore` reads `getServerSnapshot`, and two-pass rendering is the documented way to draw client-only content. Repo-verified (`react-dom` 19.3.1, `react-dom-client.production.js`): a server Suspense boundary that is client-rendered (`$!`), or still pending once the document has loaded (`$?`), reports error 419 through `onRecoverableError` unless its digest is empty. A missing `getServerSnapshot` throws error 407 during hydration. Context7-verified (Cloudflare Workers static assets): with `html_handling` "auto-trailing-slash" (the default) `/file` serves `file.html`, `/file/` redirects to `/file`, and an exact asset wins over `single-page-application` fallback. Context7-verified (Vite): `build()` with `build.ssr` and `ssr.noExternal` builds a server entry that a script can import and run.

## Decision

1. **Prerender `/` at build time.** `scripts/build/prerender.ts`, a Vite plugin of the client build, builds `apps/web/src/prerender.tsx` for Node. It runs the bundle in a process of its own (`prerender-run.ts`) on a happy-dom document at `/`. `prerender()` waits for the route table and the home screen, as `main.tsx` does, then renders the same `app` tree (`src/app.tsx`) with `renderToString`. `transformIndexHtml` (post, after the preload links) puts the markup into `#root`. It fails the build on an empty render, a Suspense boundary, a script or a `style` attribute (CSP, ADR-0011, ADR-0021).
2. **Every other route gets its own unrendered page.** The plugin writes `<path>.html` (`fare.html`, `line.html`, `settings.html`, `station.html`) with the page as it was before prerendering, so a deep link never paints the home screen. `index.html` serves `/` and every unknown path, where the route table draws the home screen too. No Worker or `wrangler.jsonc` change: Cloudflare serves `/fare` from `fare.html`.
3. **The home screen's stylesheets block the first paint on `/` only.** In `index.html` the home screen's style preloads become `<link rel="stylesheet">`, in the order Vite's preload helper links them for the screen's `import()` (`route-table-preload.ts` now lists them in that order). The bytes stay in the home screen's chunks and count in the "Home screen preload" bucket, as before. `htmlPreloads` now also reads stylesheet links, so no linked file goes uncounted. A stylesheet link of another screen fails closed (`PRELOAD_OUTSIDE`). `e2e/stylesheets.ts` reads each page's own HTML: `/` links the entry's, the route table's and the home screen's CSS; a route page links the entry's only.
4. **Hydrate without a mismatch.** `main.tsx` calls `hydrateRoot` when `#root` has markup, once `startRouteTable()` reports the table and the first screen in, and `AppRoutes` then draws both in its first render. With no markup, or a table or screen that failed, it renders afresh with `createRoot`, which replaces the markup with the failure region. What may differ between the build and the browser waits for hydration:
   - `useHydrated()` (`src/hydrated.ts`, a `useSyncExternalStore` with server snapshot `false`): `AppShell` mounts the offline chip, the palette trigger, the section nav and the map only once it is true. They load after first paint anyway; their stylesheets are lazy, and the map depends on viewport and theme. The shell keeps the nav's room, so nothing moves.
   - The navigation hooks pass their reader as the server snapshot; `useOnline` draws online.
   - The theme button draws all three icons. `shell.css` shows the one that matches the `data-theme` the boot script set before paint, so the icon is right from the first paint, with no inline script. Its label names System until hydration, then the saved theme.
   - The prerender holds the settled screen, not a pending box: no "Loading" status is in the markup, and the first load announces nothing, as before. Hydration keeps the painted nodes, so focus that a rider put there before hydration stays.
   - Loading semantics: until React has adopted it, the screen (`Arrival`'s `.screen` box) is `aria-busy="true"`, because its controls do not respond yet. Repo-verified (`react-dom` 19.3.1, `updateActivityComponent`): a visible `Activity` hydrates as a boundary of its own at the lowest (offscreen) priority, after the shell's commit, so the shell answers first and the screen a little later. A screen React draws itself is never busy. `e2e/fixtures.ts` `screenReady` waits for it (`hydrated`), so no journey presses a control before it works.
5. **The METRO-44 control delays the entry's render-blocking stylesheet** (`assets/index-*.css`) by 3 s instead of the main script. Nothing paints until it arrives, so the control still proves that a late first paint fails the check.
6. **First-visit JS fits by cutting, not by a raise.**
   - An `app` code-splitting group of every module with Rolldown's `$initial` tag keeps the whole static graph in the one entry chunk. The JSX runtime and `privacy.ts` chunks are gone, and so is their split cost.
   - Real-user vitals and the offline worker's start (`vitals.ts`, `sw/start.ts`) move into a start-up chunk, `src/startup.ts`. The app tree loads it once React has committed the shell, then after load and idle (`App` in `src/app.tsx`, `src/deferred-start.ts`, `afterIdle` from `src/idle.ts`), when both started anyway. Started from the entry instead, the worker's prompt could write into the toast region while React still hydrated it, a mismatch (planning#294). It is a deferred shell root in `bundle-budget.ts`.
7. **The offline worker caches each route page** under the path that serves it (`/fare`). An offline navigation gets its route's own page, else `/` (`pageKey`, ADR-0024 amendment).
8. **The throttled check is the target itself.** The throttled median is checked against `LCP_LIMIT_MS` (`scripts/smoke/vitals-lab.ts`), 2,500 ms, the Core Web Vitals "good" LCP, instead of ADR-0036's 3,590 ms tripwire; the separate `THROTTLED_TRIPWIRE_MS` constant is gone. The hosted median of this change, 1,956 ms (below), leaves about 28 percent headroom, and the base (3,184 to 3,256 ms hosted) fails it. It is raised only through an ADR (ADR-0035).

### Results

Hosted (GitHub-hosted runner, `Quality gates` run 49608520577, job `Build and smoke (1/3)`, head e16653842d7f9634907102498a574a69d2012f2e, PR #297): Slow 4G median **1,956 ms** (1,928 to 1,976; runs 1,960, 1,968, 1,928, 1,976, 1,948, 1,956, 1,956), max CLS 0.0000; unthrottled lab LCP 136 ms; the METRO-44 control 3,092 ms, a failure as designed. The hosted medians before were 3,184 to 3,256 ms (ADR-0036 amendment).

Local, this machine, the lab run of `bun run smoke` (`e2e/web-vitals-lab.e2e.ts`), 7 cold loads each. The METRO-44 control measures 3,104 and 3,128 ms, a failure as designed.

| Measure                                         | Before (6bffb3e)                               | After                                                               |
| ----------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------- |
| Slow 4G median LCP (DevTools preset)            | 3,240 ms (3,200 to 3,256)                      | 2,012 ms (1,996 to 2,028); an earlier run 2,024 ms (1,992 to 2,044) |
| Unthrottled lab LCP (Desktop Chrome)            | 132 ms                                         | 92 ms                                                               |
| Max CLS on Slow 4G                              | 0.0007                                         | 0.0000                                                              |
| `index.html` raw / gzip                         | 3,914 / 1,166                                  | 10,195 / 2,866; a route page 3,744 / 1,140                          |
| First-visit JS raw / gzip (of 250,000 / 80,000) | 249,578 / 79,970                               | 249,966 / 79,615                                                    |
| First-visit JS files                            | entry, JSX runtime, `privacy`, `theme-boot.js` | entry, `theme-boot.js`                                              |
| First-visit CSS raw / gzip (of 20,000 / 6,000)  | 19,316 / 4,940                                 | 19,508 / 4,991                                                      |
| First-visit preload (of 6,200 / 3,000)          | 6,029 / 2,837                                  | 6,012 / 2,821                                                       |
| Home screen preload (of 91,800 / 30,800)        | 67,396 / 23,037                                | 67,336 / 23,129                                                     |

Computed style, Repo-verified: `/` from the base build and from this build, every element in `#root` at 412 px (light, dark) and 1,280 px (light), compared as sorted property sets. Of 205 elements, the only differences are the brand mark's `url(#…)` ids. They come from `useId`, whose ids differ in form between a client render and a hydrated server render. The theme button's own differences are its three icons. The stylesheets load in the same order for the home screen; the deferred parts' sheets now follow it.

## Consequences

- Easier: the first paint of `/` no longer waits for any script. The entry, the route table and the home screen only make the page interactive.
- Harder: every component in the first screen must draw the same at build time and in hydration (`docs/agents/ui.md`). A mismatch logs a recoverable error, which fails smoke and the Vitest hydration test.
- The build runs a second, server build and a child process (under a second on this machine). A build without a Maps key prerenders the page that build draws, so build and page always agree.
- `index.html` grows by about 6.3 KB raw, 1.7 KB gzip. A route page is the old page, without the JSX runtime and `privacy` preloads.
- Before hydration the page shows the final content but does not react; a press before hydration does nothing, and the screen says so with `aria-busy`. On Slow 4G that window lasts until the table and the home screen have run, which is when the page used to show its first content.
- Observed (Chromium, the offline journey of `notice-next-step.e2e.ts`): a press on "Use my location" after the shell's commit but before the screen had hydrated was not acted on; the button had no React props yet. That is why the busy state sits on the screen, not on the shell.
- Inferred from React's hydration rules: a DOM change inside `#root` before hydration (a browser extension, say) makes hydration report a recoverable error, and React draws the page afresh. The reporter logs only the fixed label.
- Journeys changed with the page, each keeping its intent: `screenReady` waits for hydration; the lazy pending state (`lazy-section.e2e.ts`) and the stylesheet-at-commit check (`stylesheet-rules.e2e.ts`, planning#254) run on a screen React draws (Line, or Nearby reached from Line); every built page is held to the offline wording rule (`station-picker.e2e.ts`); the offline test server serves route pages as Cloudflare does; a blocked Nearby chunk now fails as a script import (`Render error: TypeError`, `toast.e2e.ts`).
- Before hydration the theme button's label names System for a rider who saved Light or Dark; the icon is right. Hydration corrects the label.
- `/fare/` now redirects to `/fare` (Cloudflare `html_handling`) instead of drawing the screen at the slash path.
- First-visit JS has 34 raw and 385 gzip bytes left. The raw room is the tight one.
- Revisit on a React upgrade (hydration error codes 407 and 419, `$initial` and the chunking on a Rolldown upgrade).

## Alternatives considered

- `createRoot` over the prerendered markup: rejected. It replaces the painted nodes; the earlier attempt measured a later, larger LCP entry (about 4.55 s), and focus and typed text before the takeover are lost.
- One `index.html` for every path, with the boot script hiding the markup on a deep link: rejected. It adds first-visit JS that has no room, and a deep link would still download the home screen's markup.
- Routing every navigation through the Worker to pick the page: rejected. It costs a Worker run per navigation; static pages per route need none.
- Prerendering the lazy shell parts too: rejected. Their stylesheets are lazy, so they would paint unstyled, and the map depends on viewport and theme.
- Inline critical CSS: rejected. The CSP and `docs/agents/ui.md` forbid `<style>` and inline styles.
- Raising first-visit JS for `hydrateRoot`: rejected. ADR-0035 allows a raise only by ADR after a measured LCP under 2,500 ms, and the CTO's brief for this work asked for no raise. Bytes were cut instead.
- Changing the METRO-44 control to measure something other than the first paint: rejected; only the delayed resource changes.

## Confirmation

- `scripts/build/prerender.test.ts`: the real prerender draws the home screen with no Suspense boundary and lists the other routes. The plugin fills `#root`, links the home screen's stylesheets and writes each route page. It refuses a Suspense boundary, a script, a `style` attribute, an empty render, a missing root, no stylesheet preload and a bad route path.
- `apps/web/src/prerender.test.tsx`: `main.tsx` hydrates the prerendered markup with a saved Dark theme. There is no recoverable error (console guard), the painted nodes stay, the label follows the saved theme and the lazy parts mount.
- `scripts/gates/bundle-budget.test.ts`: stylesheet links count in the home screen preload, and another screen's fails closed. `scripts/build/route-table-preload.test.ts`: the preloads.
- `apps/web/src/sw/worker.test.ts` and `scripts/build/sw-plugin.test.ts`: route pages precached by path and served offline by `pageKey`.
- `e2e/web-vitals-lab.e2e.ts` and `scripts/smoke/vitals-lab.test.ts`: the throttled check at 2,500 ms (`LCP_LIMIT_MS`, pinned at 2,500; 1,956 ms passes, the base's 3,256 ms fails) and the changed METRO-44 control. `e2e/stylesheets.ts` through the journeys that read it. `e2e/offline-shell.e2e.ts`: offline pages.
- `apps/web/src/startup.test.ts`, `apps/web/src/deferred-start.test.ts`, `apps/web/src/app.test.tsx`, `scripts/build/brand-assets.test.ts`: the start-up chunk and its wiring.

## Amendment: every route is prerendered (planning#300, 2026-12-16)

Context, Repo-verified at cbf7b19: decision 2 gave every other route the unrendered page. Its LCP `h1` waited for the entry and a late-discovered screen chunk, so Lighthouse 13.8 mobile scored `/fare` 99, `/line` 94, `/settings` 94 and `/station` 95 (LCP 1.6 to 3.0 s, below). That page also preloaded the home screen's chunks and stylesheets on every route, and, captured in `transformIndexHtml` before Vite resolved its asset placeholders, preloaded `__VITE_ASSET__…` instead of the font. Every page carried the `/` title, canonical URL and `og:url`.

Decision, replacing decision 2 and extending decisions 1 and 3:

- The prerender runs once per route, each in its own process on a document at the route's path (`renderInNode`). `prerender()` also returns the route's title.
- The pages are written in `generateBundle` from the finished `index.html`, so every asset placeholder is resolved. Each page modulepreloads the route table and its own screen's chunks and links its screen's stylesheets as stylesheets (`routeTablePreloads(bundle, entry, path)`, `ROUTE_SCREENS` in `scripts/build/route-table-preload.ts`). It has its route's `<title>`, canonical URL and `og:url`. `index.html` keeps the same links as before, so no first-visit bucket changes.
- The build fails (`pageProblems`) when a page holds `__VITE_ASSET__` or links another route's screen chunk or stylesheet, and when a prerendered route has no entry in `ROUTE_SCREENS`.
- `main.tsx` hydrates only when the URL has no query. A query (a fare's stations, a station) draws other content than the page's markup, so that page renders afresh with `createRoot`, as a failed table does. It renders only once the route table and the screen are in, so its first commit draws the screen straight over the painted page, never a pending one, and `screenReady` (`e2e/fixtures.ts`) holds until that commit.
- Settings reads the theme and pace with server snapshots (System, Normal) and shows the saved ones after hydration.
- Station detail titles the document with the station's name ("Farmgate station"). `AppRoutes` sets the route's title in a layout effect, so the screen's own effect runs after it.
- No page load shows a pending screen now, so the lazy pending state (`lazy-section.e2e.ts`) is checked on an in-app move from Nearby to Line, Line's chunk parked. The planning#254 commit check holds Nearby's own stylesheet, since every page already links the shared ones.

Results, Lighthouse 13.8.0 mobile (default Slow 4G simulation), `bunx lighthouse` against the built client served brotli-compressed (quality 11) by a throwaway local server that serves `/x` from `x.html` like Cloudflare; build with `VITE_GOOGLE_MAPS_API_KEY=fake-key-for-tests`. Performance / LCP:

| Route       | Before (cbf7b19) | After, two runs                |
| ----------- | ---------------- | ------------------------------ |
| `/`         | 100 / 933 ms     | 100 / 903 ms; 100 / 903 ms     |
| `/fare`     | 99 / 1,561 ms    | 100 / 1,056 ms; 100 / 1,053 ms |
| `/line`     | 94 / 3,026 ms    | 100 / 957 ms; 100 / 904 ms     |
| `/settings` | 94 / 3,019 ms    | 100 / 1,055 ms; 100 / 1,054 ms |
| `/station`  | 95 / 2,858 ms    | 100 / 1,054 ms; 100 / 1,055 ms |

The "Before" column is this change's own base and method: main at cbf7b19, measured with the server above. The ticket's audit figures (91 to 94, LCP 3.2 to 3.5 s on 13846c1) came from an earlier base and the audit's own brotli emulation, so the two do not compare one to one.

A link with a query, which renders afresh (two runs each, same method): `/station?station=farmgate` 95 / 2,856 ms both runs, and `/fare?from=uttara-north&to=motijheel` 95 / 2,858 ms and 2,857 ms. The base scored 94 / 3,055 ms and 94 / 3,051 ms. The painted bare screen is replaced once the screen's chunk has run, and the replacement is the LCP. Hydrating these links would need the query in the build's markup; that is not done here.

Accessibility, Best Practices and SEO were 100 on every route in every run. A first run after the server started scored `/` 85 (TBT 597 ms) and `/line` 98 while the server compressed each file on first request; the two runs above followed it. First-visit JS 249,131 raw / 79,358 gzip (249,103 / 79,348 before; limits unchanged at 250,000 / 80,000).

Consequences: a deep link with a query paints the route's bare screen first, then React replaces it with the real screen in one commit; its LCP is that replacement. A route page grows to between 7.5 and 23.5 KB raw, the size of its screen's markup. A new route needs a line in `ROUTE_SCREENS`, or the build fails.

## Amendment: station pages (planning#305, 2026-12-17)

Context, Repo-verified at 7b7e15b: Station detail took its station in the query (`/station?station=farmgate`), which the build cannot prerender, so a shared station link painted the bare screen and React replaced it: Lighthouse 13.8 mobile 95 / LCP 2,856 ms (above). Context7-verified (Cloudflare Workers static assets, 2026-12-17): a `_redirects` rule cannot match a query string ("Query Parameters" unsupported), and with `html_handling` "auto-trailing-slash" `/file` serves `file.html`.

Decision, extending the planning#300 amendment and amending [ADR-0028](0028-screen-composition.md):

- Each station has its own page, `/station/<id>`, and every in-app link to a station uses it (`stationHref`, the Line rows, the trip list, the palette). `navigation.tsx` reads that path as the route's own form, `/station?station=<id>`, so the route table, `stationParam` and the privacy check (`looksLikePosition`) see one form; `navigate` also refuses a decoded path segment that looks like a position. A station id is never a position.
- The prerender lists one page per station of the dataset after the routes; the build writes `station/<id>.html`, titled "Farmgate station", with its own canonical URL and `og:url`, and links Station detail's chunks and stylesheets as `/station` does. The build fails when a station of the dataset has no page (`missingStationPages`). The offline worker precaches them by path, like the route pages.
- The root carries the URL its markup was built for (`<div id="root" data-page="/station/farmgate">`). `main.tsx` hydrates only when it equals the page's path and query, else renders afresh as for a query. This replaces "hydrates only when the URL has no query": the SPA page served at an unknown path, or at a station page the line lacks, renders afresh instead of hydrating home markup as another screen.
- An old link, `/station?station=<id>`, renders afresh as before, then Station detail replaces the URL with the station's page (`navigate(…, { replace: true })`, no new history entry). The redirect lives in the lazy screen, so it costs no first-visit byte; a `_redirects` rule cannot match the query.
- Fare links keep their query form: 16 × 15 pairs are too many to prerender.

Results, same method as the planning#300 amendment (Lighthouse 13.8.0 mobile, brotli quality 11, build with `VITE_GOOGLE_MAPS_API_KEY=fake-key-for-tests`), performance / LCP: `/station/farmgate` 100 / 1,055 ms in both runs (FCP 1,055 ms, TBT 0 ms, CLS 0.0008); Accessibility, Best Practices and SEO 100. The old link `/station?station=farmgate` is unchanged at 95 / 2,856 ms and ends at `/station/farmgate`. First-visit JS 249,412 raw / 79,477 gzip (249,131 / 79,358 before; limits unchanged at 250,000 / 80,000). Worker 5,417 / 2,418 (5,081 / 2,286 before), for the longer precache list.

Consequences: a station page is 15.4 to 16.0 KB raw; the offline precache grows by 16 such pages. An unknown path now renders afresh rather than hydrating, a later first paint only on a URL no link makes.

## Amendment: fare pair pages (planning#306, 2026-12-17)

Context, Repo-verified at 7f04d15: a shared fare link, `/fare?from=uttara-north&to=motijheel`, painted the bare Route and fare screen, then React replaced it: Lighthouse 13.8 mobile 95 / LCP 2,855 ms. The planning#305 amendment kept fare links in query form because 16 × 15 pairs seemed too many to prerender. Measured here (fake-key build, this machine), with a pair page at 26.5 to 27.4 KB raw (3.8 KB gzip, 3.2 KB brotli):

| Option                                                          | Pages | Added size  | `bun run build` |
| --------------------------------------------------------------- | ----- | ----------- | --------------- |
| Base                                                            | none  | none        | 7.1 s           |
| One page per pair, `/fare/<from>/<to>`                          | 240   | 6.49 MB raw | 15.8 to 22.4 s  |
| One page per origin, `/fare/<from>`, To filled in on the client | 16    | 0.40 MB raw | 9.3 s           |

A pair link on a per-origin page would draw its ticket only once the screen's chunk has run, the same moment the query link's replacement happens now (Inferred, not measured). Only the pair pages put the fare in the first paint. Routing `/fare?…` through the Worker to pick a page was rejected by the CTO: `_headers`, which carries the CSP, does not apply to Worker-generated responses (Context7-verified, Cloudflare Workers static assets), so the CSP would need a second copy (ADR-0011), and the Worker would read every shared fare link (ADR-0009).

Decision, CTO ruling on planning#306, extending the planning#305 amendment and amending [ADR-0028](0028-screen-composition.md):

- A fare between two different stations has its own page, `/fare/<from>/<to>`. Route and fare writes it once both ends are set, and Station detail's fare rows link it (`fareHref`). One end alone, and the same station twice, keep the query form; neither has a page.
- `navigation.tsx` reads the page as its route's form, `/fare?from=<from>&to=<to>`, through one pattern shared with station pages. The route table, `stationEndParam`, refused queries and `looksLikePosition` then see one form. `navigate` refuses a decoded path segment that looks like a position (both directions, as for station pages). The reader adds 67 raw bytes to first-visit JS.
- The prerender lists every ordered pair of two stations after the station pages. The build writes `fare/<from>/<to>.html` with the pair's markup, the route's title, its own canonical URL and `og:url`, and fails when a pair has no page (`missingFarePages`). The pages after `/` render in one process that moves its happy-dom document to each path in turn (`prerender-run.ts`), instead of a process per page. With a process per page the prerender took 60 to 62 s on the 2-core CI runners, longer than the 60 s the smoke webServer allows for build and preview (hosted run 49902569239). One process renders all 260 in about 2 s on this machine, and all 261 pages came out byte for byte the same as with a process per page. The module state a run keeps, the route table and each screen's import, is the same for every page.
- An old link, `/fare?from=<a>&to=<b>`, renders afresh as before, then Route and fare replaces the URL with the pair's page (no new history entry).
- The offline worker does not precache the pair pages (about 6.5 MB). Offline, `pageKey` answers a pair's page with the `/fare` page, whose `data-page` differs, so the app draws the pair afresh.

Results, same method as the planning#300 amendment: see the planning#306 pull request for Lighthouse and budget figures.

Consequences: a shared fare link paints its ticket in the HTML; the deploy carries 240 more HTML files. A station added to the dataset adds 2 × 16 fare pages, and the build fails until they exist. The build takes about 9 s longer on this machine.

## Amendment 2026-12-22 (planning#324): unknown paths

`index.html` no longer serves every unknown path. A path that matches no file gets the 404 page with a 404, except under `station/` and `fare/`, where `station/404.html` and `fare/404.html`, copies of the prerendered `station.html` and `fare.html`, answer with a 404: they paint that route's screen first and the app draws it afresh, as `data-page` differs from the path. See [ADR-0040](0040-real-404-page.md).
