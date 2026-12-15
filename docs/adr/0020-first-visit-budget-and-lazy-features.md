# ADR-0020: Budget the first visit, cap all files, and load features lazily

- Status: Superseded by ADR-0029
- Date: 2026-11-08
- Ticket and specification: METRO-104 (Plane); no separate specification, the ticket's owner decision of 2026-11-08 (gate policy, approved with "ok") is the contract.

> Superseded 2026-12-14 by [ADR-0029](0029-bundle-budget-model-v2.md#current-decision-2026-12-14) (planning#227): the current bundle budget and lazy-loading rule, including this record's first-visit set, manifest rules, `lazyFeature` and its amendments below, is stated once there. No decision changed with this note. The status was "Accepted (the combined first-visit limit and the all-files ceiling are superseded by ADR-0023)"; the text below is left as written.

> Partly superseded by [ADR-0023](0023-bundle-budget-model.md) (METRO-116, 2026-11-09): the first-visit limit is split into JS (250,000 / 80,000, unchanged) and CSS, and the all-files ceiling is replaced by per-screen limits and a shared lazy allowance, with unclassified chunks failing. Wherever the text below speaks of the ceiling, read ADR-0023. The first-visit set, the manifest rules and `lazyFeature` stand.

## Context

The bundle gate summed every JS and CSS file against 250,000 bytes raw and 80,000 gzip (METRO-12). After METRO-44 part B the build was 248,941 / 79,213, so the next feature of any size would fail, and a lazy chunk could not help because it counted the same as the entry. The budget exists to bound how much a first visit must download and parse, not how many files a product has. Part C added an entry-chunk check, then the orchestrator equalised it to the totals as an interim step ([ADR-0019](0019-telemetry-endpoint.md), [METRO-44c evidence](../evidence/metro-44c.md)), which left it inert.

- Context7-verified (Vite 8.3.5 docs): `build.manifest: true` writes `.vite/manifest.json` into the output directory. A chunk lists its static `imports` and its `dynamicImports` as manifest keys, and its `css` files. The HTML entry has key `index.html` and `isEntry: true`.
- Repo-verified: the client build writes `apps/web/dist/client/.vite/manifest.json`. `dist/client` holds `_headers`, `.assetsignore`, `favicon.svg`, `index.html`, `assets/index-*.css`, `assets/index-*.js`, `assets/web-vitals-*.js` and `.vite/manifest.json`; the plugin-written `.assetsignore` lists `wrangler.json` and `.dev.vars`, not `.vite`. The first dry-run counts (`wrangler deploy --dry-run` read 7 files before and 9 after, as a bare count) differ by exactly the two new build outputs, `assets/web-vitals-*.js` and `.vite/manifest.json`; with `WRANGLER_LOG=debug` the run lists each path. Left alone, the manifest would be uploaded and served at `/.vite/manifest.json`. It is a build artefact only `scripts/gates/bundle-budget.ts` needs, and that script reads the local `dist/client`, not the deployed site, so `apps/web/public/.assetsignore` (`.vite`) now excludes it. The plugin merges that file into its own: the built `.assetsignore` lists `.vite`, `wrangler.json`, `.dev.vars`, and the dry-run logs `Ignoring asset: .vite` and `.vite\manifest.json` (Repo-verified).

## Decision

We will apply the existing limits, 250,000 raw and 80,000 gzip, to the first-visit set and add a separate ceiling for all emitted JS and CSS.

- First-visit set (`scripts/gates/bundle-budget.ts`): the `index.html` manifest entry, the transitive closure of its `imports`, and the `css` of each, every file once. `dynamicImports` are never followed, so a lazy chunk and its CSS stay out. Gzip is computed per file, as before. Neither limit is raised.
- Ceiling for all files: 400,000 raw and 125,000 gzip, the owner's recommendation. After this change all files measure 250,801 / 80,244; the ceiling is about 1.6 times that, room for a few lazy features while a runaway still fails. It is a growth tripwire, not a load budget. All files already use about 63 percent of it, so it has little room; do not raise it to pass. The revisit rule is this prose plus a printed note: `bundle:check` prints the percent of the ceiling used and, above 50 percent, a non-failing "growth tripwire: revisit the ceiling" line. Nothing else enforces the revisit.
- `bun run bundle:check` lists every file marked `first-visit` or `lazy`, then prints both totals with their limits. It fails closed, with one fixed message, when the manifest is missing, unparsable, has no `index.html` entry, names an import the manifest lacks, or names a first-visit file that is not on disk. With a second fixed message it also fails when an emitted `.js` or `.css` file is not listed in the manifest (as a chunk `file` or in a `css` list), so an orphan or a stale manifest cannot pass. `.vite` is never counted in the sums. An import cycle terminates through a visited set. The interim entry check is removed; the first-visit check subsumes it.
- Pattern: a feature beyond the landing route is loaded with `lazyFeature(() => import("./features/x/X"))` from `apps/web/src/lazy-feature.tsx`: `React.lazy` inside `Suspense`, a fixed pending status (`<output>`, visible text, no spinner and no animation, so nothing depends on reduced-motion handling), and a fixed failure message with a "Reload the page" button (a native button calling an injectable reload, `window.location.reload` by default). It reloads rather than importing again because React caches a rejected `lazy` result, a browser may cache a failed `import()` of the same specifier for the life of the document (Unverified in a real browser), and after a deploy an old page asks for hashed chunks that no longer exist; only a reload fetches the new HTML and chunk names. On failure focus moves to a `tabIndex={-1}` region named by the fixed text, with no `role="alert"`, so the text is announced once, as on a route change. The error is never rendered; the root callbacks log only its built-in class name. Dynamic imports must be literal `import()` calls so Vite can split them.
- First use: `web-vitals` is loaded with `import()` once the page has loaded and is idle (`requestIdleCallback` with a 1 s timeout; a 1 s timer where it is missing). A failed load is dropped with no log, and each observer is registered in its own `try`, so one failing observer does not skip the others. The landing nearest-station feature stays in the entry chunk and no screen is added.

## Consequences

- Easier: a feature can be added without touching the limits as long as it is a lazy chunk; the first-visit figure then does not move. The first visit gained 7,161 raw and 2,814 gzip bytes of headroom.
- Harder: the gate depends on the Vite manifest format and on `index.html` being the entry key. A custom build input or a manifest key change fails closed and needs a script change.
- The vitals chunk costs more in total than it saved from the entry: the first-visit set fell 6,102 raw / 2,027 gzip while the chunk is 7,962 / 3,058 (separate-chunk and import-helper overhead). Less than the ticket's estimate of about 10 KB; the numbers are in [METRO-104 evidence](https://github.com/tashfiqul-islam/metro-station-finder/blob/docs-archive-2026-12/docs/evidence/metro-104.md).
- Residual bias, size Unverified: registration waits for load, then up to 1 s of idle, then the chunk fetch. A session hidden before that sends nothing for that page view, and background tabs throttle timers, so quick bounces are under-counted and the data skews toward longer visits. Real-user metrics now register after idle. The observers read buffered entries, so LCP and CLS history is kept, but an input that happens before registration cannot finalise LCP early; LCP is then sent when the page is hidden. The vitals e2e now waits for the chunk before its simulated hide, because a page already hidden when the library starts drops earlier entries.
- Unverified: the effect of the late chunk on real users' reported LCP, INP and CLS; the lab check cannot show it. Browsers without `requestIdleCallback` use the timer, not measured here. The real-browser failure and recovery path of the lazy helper (cached failed imports, a stale page after a deploy) is not exercised by a browser test; the unit tests mock the loader and the reload.
- Known minor: the pending `<output>` can flash on a fast load; accepted rather than adding a show delay.
- Preload gap: Vite's preload helper loads a dynamic chunk's dependencies only when the dynamic import runs, so the first-visit set equals the first page load for the current build. A future build with a service worker, a second `isEntry` file (it counted toward the ceiling only; under ADR-0023 it would be unclassified and fail the gate) or extra preload links would need the first-visit rule revisited.
- `modulePreload` interplay: Vite adds a preload helper to the entry for dynamic imports. This change keeps the default (`build.modulePreload` on); turning it off saved about 0.5 KB in ADR-0019's measurement on an earlier build, but also drops preloading for future lazy routes.

## Alternatives considered

- Raise the totals: rejected by the owner; it hides growth and does not bound the first visit.
- Sum a directory such as `assets/` as the first visit: rejected, it counts lazy chunks and penalises code splitting, which is the opposite of the goal.
- Parse `index.html` for scripts and preload links: rejected, it misses static chunk imports and CSS of imported chunks; the manifest is the build's own record.
- Keep a tighter entry-only budget beside the first-visit check: rejected, the entry is a subset of the first-visit set, so it adds a second number without protecting more.
- Static import of `web-vitals` (ADR-0019's choice under the old gate): superseded, the old gate could not reward splitting.

## Confirmation

- `scripts/gates/bundle-budget.test.ts` (Bun, 100 percent): first-visit over, ceiling over, a lazy chunk that leaves the first visit unchanged, manifest missing, garbage, no entry and missing file, transitive imports and shared chunks counted once, cycles, lazy CSS excluded, a dynamic import inside a static chunk, per-file gzip and ordering. `scripts/gates/gates.test.ts` runs `scripts/gates/bundle.ts` on built fixtures.
- `apps/web/src/lazy-feature.test.tsx` and `apps/web/src/vitals.test.ts` (Vitest, 100 percent): pending then content, failure copy without the error text, the reload button (no second import), focus and roles; no load before the scheduler runs, failures swallowed without a log.
- `e2e/vitals.e2e.ts` and `e2e/web-vitals-lab.e2e.ts`: beacons still arrive and the lab LCP and CLS stay under their limits.

## Amendment 2026-12-14 (planning#193)

- The Settings screen adds a `settings` bucket (29,100 raw / 9,300 gzip) and raises the total lazy ceiling (ADR-0029) by its measured need, from 147,000 / 45,000 to 159,700 / 49,400 (`scripts/gates/bundle-budget.ts`); no first-visit limit moves.

## Amendment 2026-12-14 (planning#190)

- Route and fare adds a `fare` bucket (56,700 raw / 18,800 gzip, its measured 43,612 / 14,428 plus 30 percent) and raises the total lazy ceiling (ADR-0029) by its measured growth (137,810 / 45,983 at ba3c4c9 to 159,451 / 54,772), rounded up to the next hundred, from 159,700 / 49,400 to 181,400 / 58,200 (`scripts/gates/bundle-budget.ts`); no first-visit limit moves.

## Amendment 2026-12-14 (planning#194)

- Station detail adds a `station` bucket (43,100 raw / 16,400 gzip, its measured 33,134 / 12,572 plus 30 percent) and raises the total lazy ceiling (ADR-0029) by its measured growth (159,620 / 54,847 at 61b3532 to 174,676 / 61,805), rounded up to the next hundred, from 181,400 / 58,200 to 196,500 / 65,200 (`scripts/gates/bundle-budget.ts`); no first-visit limit moves.

## Amendment 2026-12-14 (planning#207)

Context (Repo-verified, `bun run build` and `bun run bundle:check` at 4ba8298): first-visit JS was 249,911 raw / 79,433 gzip of 250,000 / 80,000. Each route cost the entry chunk about 500 raw bytes (the Station detail route alone 513: its `defineRoute` entry and its screen's names and indices in Vite's preload map), the section-nav labels and icons 588, and the JS names in the preload map 743. Each new screen also edited the bucket list here and two e2e stylesheet counts.

Decision:

- The route table is a lazy chunk. Only `AppRoutes` imports `routes.tsx`, and only as `import("./routes")` (and types). That chunk carries the routes, their titles, tabs, icons and screen loaders, with Vite's preload list of each screen. It also carries the code that draws a screen (`route-screens.tsx`: the arrival focus, the kept screens, each route's lazy boundary). `matchRoute` moved to `navigation.tsx`.
- The table adds no serial network step. `scripts/build/route-table-preload.ts` links the table chunk and its static imports as `<link rel="modulepreload">` in the built `index.html`: a few HTML bytes, no entry JS. `main.tsx` starts the import at module evaluation (`startRouteTable`), and when the table is in, it starts the current path's screen import before React renders the route. The table goes into `AppRoutes` state without a Suspense boundary of its own. A first version used one, and React's reveal throttle held the first screen's request back by about 300 ms.
- First paint is unchanged: the shell, with room for the section nav, and the pending box. While the table loads the box is silent; the screen's pending status that replaces it speaks, as before, so a first load announces "Loading" once. If the table chunk cannot be fetched, the fixed failure region with Reload shows, as for a screen. Accepted by the CTO: a brand-link click before the table loads is a page load, and a deep link keeps the page's own title until the table arrives.
- The table chunk and its static imports are first-visit downloads: the HTML preloads them. They get a bucket of their own, `first-visit preload` (`FIRST_VISIT_PRELOAD_LIMIT`). It counts every file `index.html` links as `modulepreload` beyond the first-visit set. The limit is the measured 4,712 raw / 2,259 gzip plus 30 percent: 6,200 / 3,000. A preloaded file the build lacks fails closed. These bytes are not folded into the 250,000 first-visit JS limit. They also count in every screen's bucket, as the table loads before any screen.
- Budget: one per-screen limit replaces the per-screen buckets, as the CTO ruled.
  - A screen is a chunk the route table (`src/routes.tsx`) lists in its manifest `dynamicImports`. Any other lazy chunk that no screen, route table or deferred shell root reaches fails closed, a lazy part of a feature included.
  - Each screen counts its full static closure, as before, plus the route table's closure.
  - The limit is the largest screen, Nearby, at 83,743 raw / 28,172 gzip with the table, plus 30 percent, rounded up to the next hundred: 108,900 / 36,700.
  - A new screen adds no line of its own. It raises only the total lazy ceiling, by its measured need: a one-number change, with the owner's approval.
  - The first-visit JS and CSS limits, the deferred shell and map layer limits and the total lazy ceiling (196,500 / 65,200) are unchanged.
- `bun run route-cost` (`scripts/gates/route-cost.ts`, in the CI build job) builds the client twice from the app's Vite config, with and without a fixture route (a tab with a typed query). It enforces the CTO's two limits. The route must add under 100 raw bytes to the first-visit files (the entry and its static closure): 146 at 4ba8298, 0 now. It must add under 200 raw bytes to those files plus the first-visit preload: 143 now, all of it the route's own entry in the preloaded table. The preload bucket also bounds that growth over many routes.
- The e2e stylesheet checks are rules, not counts (`e2e/stylesheets.ts`). Loaded means present in `document.styleSheets`. The rules:
  - every stylesheet is a first-party linked file under `/assets/`, and every linked one has loaded;
  - none is loaded twice;
  - the HTML links exactly the entry's first-visit CSS, and it has loaded;
  - each shown screen's stylesheets have loaded, and none that only screens not shown need has.

  `e2e/stylesheet-rules.e2e.ts` plants a duplicate, another screen's stylesheet and a 404 stylesheet, and expects each to fail. `e2e/route-table-preload.e2e.ts` fails if the table chunk is requested after `domInteractive`, that is, by the entry instead of the HTML.

Measured on this branch merged with `feature/metro-rebuild` at c448614 (`bun run build`, then `bun run bundle:check`):

| Bucket              | Before (4ba8298) | After                            | Limit            |
| ------------------- | ---------------- | -------------------------------- | ---------------- |
| First-visit JS      | 249,911 / 79,433 | 247,116 / 78,501                 | 250,000 / 80,000 |
| Entry chunk         | 249,316 / 79,084 | 246,521 / 78,152                 | (in the above)   |
| Nearby (closure)    | 79,061 / 26,068  | 83,743 / 28,172 (route table in) | 108,900 / 36,700 |
| Deferred shell      | 31,270 / 13,616  | 31,467 / 13,779                  | 32,000 / 14,000  |
| Total lazy          | 174,452 / 61,686 | 179,158 / 63,696                 | 196,500 / 65,200 |
| First-visit preload | none             | 4,712 / 2,259 (table + station)  | 6,200 / 3,000    |

Lab LCP (`vitals-lab`, chromium, the same machine, 10 runs each). Base c448614: median 426 ms in one run and 416 ms in a second. With the table preloaded and started early: median 424 ms. With the first version (no preload, Suspense gate): median about 720 ms. CLS 0 throughout.

Consequences:

- Easier: a screen adds one `defineRoute` entry (ADR-0028 unchanged), nothing to the entry, and nothing to the e2e stylesheet checks. Its budget edit is the total lazy ceiling only. First-visit JS headroom is 2,884 raw / 1,499 gzip.
- Harder: the total lazy ceiling, at 97.7 percent of its gzip, is now the bound that matters, so the next screen of any size raises it. The per-screen limit is looser than the old per-screen buckets for every screen but Nearby's raw, and looser than Nearby's old gzip limit (30,000).
- The deferred shell is at 98.3 percent raw / 98.4 percent gzip: the core station-id check moved with the table into a 195-byte shared chunk that the deferred shell also counts.
- Unverified: the table preload on a throttled real network. The lab runs unthrottled on localhost.

## Amendment 2026-12-14 (planning#197)

- Rule (CTO ruling on planning#197, 2026-12-14): each raised limit is the measured value with the Google base map, rounded up to the next hundred; where the measured value fits the old limit, the old limit stays. Measured with the change, built over base 481403e (`scripts/gates/bundle-budget.ts`):
  - Deferred shell (ADR-0029): 35,714 / 15,396 gives 35,800 / 15,400 (was 32,000 / 14,000).
  - Map layer: 28,370 raw fits 28,400, which stays; 10,899 gzip gives 10,900 (was 10,600).
  - Total lazy: 187,786 raw fits 196,500, which stays; 67,302 gzip gives 67,400 (was 65,200).
- The per-screen limit, the first-visit preload limit and every first-visit limit are unchanged. The first visit is 247,200 of 250,000.
- Why the deferred shell grew: from 31,467 / 13,781 on 481403e to 35,714 / 15,396. The Maps adapter chunk `maps-*.js` grew from 5,241 / 2,548 to 9,488 / 4,161 (+4,247 / +1,613), all of the raw growth. The other 2 gzip bytes are the other shell chunks compressing differently. That chunk is where the base-map code belongs, behind the adapter's lazy boundary. `MapLayer` (its own bucket) imports from the adapter only the value `useMaps` and the context types from `context.ts`, which is in the entry, so no base-map code reaches a shell chunk. The overlay code stays in the map-layer chunk. shortcut: it fits the budget; move it into the base-map chunk if the per-screen cap tightens.

## Amendment 2026-12-15 (planning#259)

Context:

- React DOM 19.3.1 (installed, `apps/web/node_modules/react-dom/package.json`) sets `FALLBACK_THROTTLE_MS = 300`. A commit on retry lanes only (a suspended boundary that reveals its content, or its error, after its fallback was shown) waits until 300 ms after the last fallback change when more than 10 ms of that window is left. Repo-verified in `cjs/react-dom-client.development.js` (`globalMostRecentFallbackTime`, the retry-lane check before `completeRootWhenReady`). The React docs state the rule: "React reveals suspended content at most once every 300ms" (Suspense caveats, Context7-verified).
- `React.lazy` suspends on its first render even when the module is already in: its initializer calls the loader and throws the pending thenable before the `then` callbacks run (`react/cjs/react.development.js`, `lazyInitializer`). A navigation is a synchronous update (`useSyncExternalStore` in `navigation.tsx`), so the fallback commits at once and the reveal is throttled.
- Measured before the change (base 39bee5c, temporary Playwright probe, chromium, built app, 10 client navigations from Station detail to each tab): "Loading" showed for a median of 308 ms (Settings) and 307 ms (Fare), while in 16 of 20 runs the screen chunk had arrived 18 to 177 ms after "Loading" appeared.

Candidates:

- Preloading on intent (hover or focus): rejected. The chunk would be in, but the lazy boundary still suspends once, so "Loading" still lasts 300 ms; it would also fetch chunks the rider may never open.
- `startTransition`: not available without changing navigation. `useSyncExternalStore` updates always render synchronously, and a newly mounted Suspense boundary shows its fallback even in a transition.
- Drawing a screen only once its import has settled, outside any Suspense boundary: the pattern planning#244 already uses for the first screen. Chosen. It is plain React state; no React internals are touched.

Decision:

- `settledCache` (`lazy-feature.tsx`) imports a feature once per loader and keeps the result: the component, or null when the import failed. `AppRoutes` holds one per page (component state, so each mount and each test starts empty) and starts the first route's import in the route table's chain, so a first screen that is already in settles before the table's commit (planning#244).
- `Kept` (`route-screens.tsx`) starts its route's import and draws the screen once it has settled, without its lazy boundary, in the commit that follows the import. Until then it shows the route's fixed pending state outside any Suspense boundary: speaking on a first load, silent after a navigation (the route status announces it), as the boundary's own fallback did. A screen never changes form once settled, so it keeps its state.
- A failed import is still drawn through a lazy boundary, so the fixed failure region, its focus and Reload button are unchanged. That boundary suspends once, so a failure region still appears 300 ms after its pending box. Accepted: it is the rare path.
- Follow-ups (planning#276): that boundary's loader is the cache's own import (`started`), so a failed chunk is requested once, not again by the boundary, and the failure region keeps the original error. A module with no default export settles as a component that throws a `TypeError` when drawn, so the error reaches the root error boundary instead of leaving "Loading" on screen. The per-route lazy boundary (`toEntry`) is gone: `Kept` makes its failure boundary itself.
- The ADR-0020 pending-box contract and the e2e `screenReady` signal (the word "Loading" in `main`, detached once the screen shows) are unchanged.

Budget (`bun run build`, then `bun run bundle:check`; no limit changed). The first version kept the state and the drawing in `AppRoutes` and failed the first-visit gzip limit, so the code moved: the cache to the entry's `lazy-feature.tsx`, the drawing into `Kept` in the preloaded route table chunk.

| Bucket              | Base 39bee5c     | This change      | Limit            |
| ------------------- | ---------------- | ---------------- | ---------------- |
| First-visit JS      | 249,520 / 79,946 | 249,584 / 79,971 | 250,000 / 80,000 |
| First-visit preload | 5,952 / 2,730    | 6,173 / 2,834    | 6,200 / 3,000    |

Measured after the change, same probe (chromium; run beside the other e2e specs): "Loading" showed for a median of 76 ms (Settings) and 106 ms (Fare), each sample within 7 ms of its chunk's arrival (`responseEnd`); the medians follow the chunk's own timing on a loaded machine. Lab LCP (`bun run smoke -- --vitals-lab`, chromium, one run each): Slow 4G median 3,392 ms before and 3,376 ms after (tripwire 3,590 ms, unchanged); unthrottled 260 ms before and 272 ms after, single samples within run-to-run noise; CLS at most 0.001 in both.

Confirmation: `apps/web/src/AppRoutes.reveal.test.tsx`. It navigates to a screen whose chunk is in and expects the screen on the page after 20 turns of the event loop (`setImmediate`), with no pending box left. On base 39bee5c it fails (the heading is absent); with this change it passes. A second test navigates to a screen whose import fails and expects the failure region, focused, with its Reload button.

The first test is not clock-free (corrected by planning#276). React reveals a held boundary from a real 300 ms timer: react-dom keeps the `setTimeout` it found when it loaded, and the shared `vitest.setup.ts` loads it, through Testing Library, before any test file can fake timers. A probe showed that `vi.resetModules()` does not load a second react-dom. So the base failure holds only while the 20 turns end within about 290 ms; they take a few milliseconds. On a machine slow enough to pass that mark, the test would pass on base too. With the change it passes at any speed. Making it clock-free would mean faking timers in the shared setup for every web test. Rejected for one regression test.

Amendment 2026-12-15 (planning#244, [ADR-0037](0037-prerender-home-screen-and-hydrate.md)), to the planning#259 decision above: the app's own `AppRoutes` no longer holds its screen cache per mount. `startRouteTable` settles the first screen into a module-level cache (`firstScreens` in `AppRoutes.tsx`), so the hydration of the prerendered `/` draws the screen in its first render. An `AppRoutes` given its own table (a test's) still makes a cache per mount. Test isolation holds: Vitest gives each test file its own module state, and a loader's outcome is fixed within a file (its mocks are per file). The two files that make a screen fail or hang (`AppRoutes.failure.test.tsx`, `AppRoutes.loading.test.tsx`) mount the app once each. A later mount in the same file can only find a screen already settled the way its own import would settle, so it may skip the first render's pending box, which no test asserts after the first mount.
