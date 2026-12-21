# ADR-0035: Bundle limits change only by ADR; no first-visit raise while LCP misses its target

- Status: Accepted
- Date: 2026-12-15
- Ticket and specification: metro-station-finder/planning#240, no separate specification; the CTO decision recorded in the ticket is the contract. Supersedes, in [ADR-0029](0029-bundle-budget-model-v2.md) and the ADR-0020 and ADR-0034 notes it restates, every limit value and the rule that raised a limit to "the measured value rounded up to the next hundred" (including "a new screen raises only `TOTAL_LAZY_CEILING`, by its measured need"). The bucket model, the manifest rules, fail-closed classification and how the gate measures (raw and gzip bytes, gzip per file) are unchanged.

## Context

- Repo-verified (`bun run build`, then `bun run bundle:check`, at 3e480e8): every bucket sat at 87 to 100 percent of its limit. First-visit JS 249,239 of 250,000 raw; deferred shell 36,159 of 36,200; palette 24,272 of 24,300; total lazy 232,577 of 232,600. Since planning#197 each feature that did not fit raised the limit to its own measured size, rounded up to the next hundred. That records the current size; it does not bound load time.
- Repo-verified: the repository's performance target is the Core Web Vitals "good" LCP, 2,500 ms at the 75th percentile of real users (`scripts/smoke/vitals-lab.ts:7`, `LCP_LIMIT_MS`; ADR-0019:9). The lab check runs Desktop Chrome on localhost with no throttling, so it is a regression tripwire, not a user profile (`docs/evidence/metro-44c.md:22`); its LCP is about 424 ms (ADR-0020:101). It implies no byte budget by itself.
- Context7-verified (Lighthouse `docs/throttling.md`): Lighthouse's default mobile profile, "Slow 4G", is 150 ms RTT, 1,638.4 Kbps throughput and a 4x CPU slowdown, about the slowest quarter of 4G connections. This ADR uses it as the user profile behind the 2,500 ms target.
- Repo-verified, the LCP path of `/`: the HTML (3,015 raw / 999 gzip), then in one wave the entry, the first-visit CSS, `theme-boot.js`, the preloaded route table and the preloaded Hanken Grotesk font (`apps/web/index.html:53`, 34,704 bytes), then, once the table runs, the screen's chunks. The LCP element is a paragraph of the Nearby screen. A deep link puts any other screen on the same path, so every screen's bucket is on it.
- Measured on this branch (Inferred as a phone figure): main-thread task time up to the Nearby heading, Chrome DevTools Protocol `Performance.getMetrics` `TaskDuration` with `threadTicks`, unthrottled, 11 loads of the built app at 412 px: median 146 ms (84 to 159). Four times that is 584 ms on the profile.

### Shrink first (planning#240 step 1)

The entry chunk was attributed per source module with a source-map build of the same config (`vite build` with `sourcemap: true`, bytes per mapped source; 247,352 of the 248,687 bytes of that build map to a source, the rest is unmapped glue):

| Part of the entry chunk (248,644 raw / 79,035 gzip)                                                      | Raw     | Needed for                                     |
| -------------------------------------------------------------------------------------------------------- | ------- | ---------------------------------------------- |
| `react-dom` client, `react-dom`, `react`, `scheduler`, the JSX runtimes                                  | 218,113 | rendering anything                             |
| `src/shell/AppShell.tsx`, `src/shell/sheet.ts`, `src/shell/Brand.tsx`                                    | 7,945   | the first paint and the sheet from first paint |
| `src/AppRoutes.tsx`, `src/main.tsx`, `src/navigation.tsx`                                                | 5,338   | the route table load and the first route       |
| `src/lazy-feature.tsx`, Vite's preload helper and preload lists                                          | 4,702   | every lazy boundary                            |
| `src/shell/toast.tsx`                                                                                    | 2,089   | live regions that must exist before a toast    |
| `src/theme/*`, `src/storage.ts`, three theme icons                                                       | 3,302   | the theme button at first paint                |
| `src/shell/palette/PaletteLauncher.tsx`                                                                  | 1,490   | Ctrl+K from the first render (ADR-0034)        |
| Maps provider, error boundary, reporter, vitals and worker schedulers, shell copy, `Icon`, small helpers | 4,373   | the provider above every screen; failures      |

- The route screen code (`route-screens.tsx`) is already in the lazy route table (planning#207); the palette's trigger and dialog are already lazy (ADR-0034); the navigation focus option is 52 bytes of state that `navigate` writes, so it cannot leave the module that holds `navigate`.
- No module moved and none was dead. Every app module left in the entry draws the first paint or handles input from the first render; moving one behind a lazy boundary changes what a rider can do before its chunk arrives (the shortcut, the sheet drag, the theme button), which the ticket rules out. React is 87.7 percent of the entry and needs a framework change, a new dependency, to shrink. The first-visit preload is the route table (5,797 raw) and the station chunk (240), both needed before the first screen.
- Entry chunk before and after: 248,644 raw / 79,035 gzip.

## Decision

We will not raise a first-visit limit while the measured LCP misses its target, give every other limit 15 percent headroom over its measured size, and allow a limit to change only through an ADR that names the performance reason (CTO ruling on planning#240).

### The LCP target is not met today (current gap)

> Still open (planning#244). [ADR-0036](0036-slow-4g-lcp-home-screen-preload.md) cut the median to 4,704 ms on Lighthouse's DevTools Slow 4G preset (5,756 ms before, same test) and added a regression tripwire at 5,180 ms. The home screen's preloads have a new first-visit bucket, "Home screen preload" (91,800 / 30,800), whose performance reason is that measured gain.
>
> 2026-12-15: [ADR-0037](0037-prerender-home-screen-and-hydrate.md) prerenders `/`. On the same preset the hosted median is 1,956 ms (1,928 to 1,976; `Quality gates` run 49608520577 at e16653842d7f9634907102498a574a69d2012f2e), and 2,012 ms locally (3,240 ms before, same machine). The target is met on this lab preset, and the throttled check now fails above 2,500 ms. No first-visit limit was raised: ADR-0037 cut bytes instead. A raise still needs its own ADR under the rule above.

- Measured at today's size: LCP **5,788 ms**, against the 2,500 ms target.
  - Method: the built client served gzip-encoded by a throwaway local server, with Maps and `/api` blocked, Chromium at 412 px mobile.
  - Throttling: Lighthouse's DevTools-throttling Slow 4G preset, applied through CDP: 562.5 ms per-request latency, 1,474.56 Kbps down, 675 Kbps up and a 4x CPU slowdown.
  - 7 runs, median 5,788 ms (5,732 to 5,828).
- The 176,799 transferred bytes take about 960 ms of that. Most of the rest is four or five request waves in sequence at 562.5 ms each, plus the main thread.
- The arithmetic model below ignores those waves. It predicted 2,387 ms with every LCP-path limit full, so it underestimates LCP; it is kept only to show how far bytes alone could go.
- Follow-up: the CTO's ticket "Bring LCP under 2.5 s on Slow 4G". Until it lands, no first-visit limit is raised.

### Model (not validated, kept for reference)

1. LCP path: 2,500 ms less 450 ms of connection set-up, 150 ms for the HTML, 150 ms for each of two request waves and 584 ms of main thread (4 x the 146 ms measured unthrottled) leaves 1,016 ms of transfer at 204,800 bytes per second: 208,000 gzip. Less the HTML (1,000) and the preloaded font (34,704): 172,000 gzip for first-visit JS, first-visit CSS and one screen. The raw figure, 476,000, assumes every gzip limit on the path is full: 785 ms is then left for the main thread, 1.34 times today's, applied to today's 354,798 raw. The measured 5,788 ms shows this model is wrong by more than a factor of two, so it gives no basis for a raise.
2. After paint (a screen change, the palette, the deferred shell and map layer, the worker's precache): Inferred and non-binding. LCP does not apply to these loads, and the 584 ms main-thread figure was measured on the first load. (2,500 − 150 − 584) ms × 204.8 gives 361,000 gzip and 354,000 raw, as an order of magnitude only. A gzip figure above the raw one cannot bind, because a file's gzip size is never above its raw size. Total lazy has no raw bound: the precache downloads files without running them.

### Limits

| Bucket              | Measured at 3e480e8 | Limit            | Was              | Basis                                                                    |
| ------------------- | ------------------- | ---------------- | ---------------- | ------------------------------------------------------------------------ |
| First-visit JS      | 249,239 / 79,384    | 250,000 / 80,000 | 250,000 / 80,000 | Kept: no raise while LCP misses its target (0.3 / 0.8 percent headroom)  |
| First-visit CSS     | 19,835 / 5,084      | 20,000 / 6,000   | 20,000 / 6,000   | Kept: it fits; no raise without a performance basis (0.8 / 18.0 percent) |
| First-visit preload | 5,948 / 2,802       | 6,200 / 3,000    | 6,200 / 3,000    | Kept: it fits; no raise without a performance basis (4.2 / 7.1 percent)  |
| Each screen         | 85,724 / 29,552     | 98,600 / 34,000  | 108,900 / 36,700 | Headroom only: measured (Nearby, the largest) plus 15 percent; lowered   |
| Deferred shell      | 36,159 / 15,581     | 41,600 / 18,000  | 36,200 / 15,600  | Headroom only: measured plus 15 percent                                  |
| Map layer           | 28,445 / 10,906     | 32,800 / 12,600  | 28,500 / 11,000  | Headroom only: measured plus 15 percent                                  |
| Palette             | 24,272 / 9,825      | 28,000 / 11,300  | 24,300 / 9,900   | Headroom only: measured plus 15 percent                                  |
| Total lazy          | 232,577 / 83,545    | 267,500 / 96,100 | 232,600 / 83,600 | Headroom only: measured plus 15 percent                                  |
| Worker              | 5,415 / 2,440       | 6,300 / 2,900    | 6,000 / 2,800    | Headroom only: measured plus 15 percent                                  |

- The three first-visit buckets do not get 15 percent: first-visit JS and CSS raw and the preload have less. That is the ruling: their room comes from cutting bytes or request waves, not from a raise.
- A headroom-only limit has no performance basis. It is a tripwire: measured plus 15 percent, rounded up to the next hundred.
- A limit changes only in a pull request that adds an ADR, or an amendment to this one, that names the performance reason: the LCP for a first-visit bucket or a screen on a deep link, and the interaction or load time for an after-paint bucket. The ADR must show the new limit fits its load's budget with every other bucket on that load at its limit, not at its measured size. A first-visit raise also needs a measured LCP under 2,500 ms on the throttled profile above. "It no longer fits" is not a reason. A new screen adds no limit and needs no edit while the total lazy ceiling has room; when it does not fit, its pull request cuts bytes or brings that ADR.
- When a bucket fails, `bun run bundle:check` prints, after the failures: `Cut bytes first: move code that the first paint or the failing load does not need behind a lazy boundary, or delete it. A limit changes only through an ADR that names the performance reason (ADR-0035).`

## Consequences

- Easier: the lazy buckets have room for a normal ticket; the failure tells the author to cut before anything else.
- Harder: the first visit has almost no room. The next first-visit growth must cut bytes or wait for "Bring LCP under 2.5 s on Slow 4G".
- The per-screen limit falls by 10,300 / 2,700. The lazy limits rise, by 15 percent over measured, which is headroom and not a performance claim.
- Lab profile (Desktop Chrome, no throttling, `playwright.config.ts:22-27`), same method, 11 runs: median LCP 424 ms. The slowest of three interactions (the theme button, Ctrl+K, Escape) took 40 ms, an INP proxy and not the p98 of real sessions; on the throttled profile it took 80 ms. The lab check passes while the throttled profile fails, so the lab LCP is a regression tripwire only (`docs/evidence/metro-44c.md:22`).
- Inferred: the 4x CPU slowdown is a rough phone estimate, and the main-thread figure comes from one development machine. Brotli at the edge would shrink the transfer (Unverified). Revisit when real-user p75 LCP from `/api/vitals` exists.
- Not covered, as before: third-party scripts (the Google Maps script) and fonts beyond the two subtracted above.

## Alternatives considered

- Keep the rounding rule: rejected by the ticket; it turns each limit into a record of the current size.
- Raise first-visit JS to measured plus 15 percent (286,700 / 91,300), as first proposed: rejected by the CTO, because the measured Slow 4G LCP of 5,788 ms already misses the target.
- Set every limit at its modelled budget: rejected; the model underestimates LCP by more than a factor of two.
- Move the shortcut handler, the theme button or the sheet drag behind a lazy boundary to shrink the entry: rejected; each changes what a rider can do in the moment before its chunk arrives, and the ticket keeps behaviour.

## Confirmation

- `scripts/gates/bundle-budget.test.ts`: every limit is pinned to the table above, and a bucket over its limit prints the cut-bytes-first line once after the failures, while a fail-closed manifest error does not.
- `bun run build`, then `bun run bundle:check`, on the real build; `e2e/web-vitals-lab.e2e.ts` keeps the 2,500 ms LCP in the lab.

## Amendment 2026-12-15 (planning#265): floors of the buckets left above 85 percent

planning#265 asked for every bucket at or below 85 percent of its limit. After PR #273 and PR #284, four buckets stay above it. The CTO accepted these floors, measured at the PR #284 head with `bun run build && bun run bundle:check`:

| Bucket                | Used of limit (raw / gzip)           | Headroom (raw / gzip) | Why it cannot reach 85 percent now                                                                                                                                                                          |
| --------------------- | ------------------------------------ | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First-visit JS        | 249,446 / 79,934 of 250,000 / 80,000 | 554 / 66              | React and react-dom alone, about 218,000 raw, are more than the 85 percent target of 212,500 raw.                                                                                                           |
| First-visit CSS (raw) | 19,316 of 20,000                     | 684                   | About 5,300 bytes are the three theme blocks (light, dark, OS dark). `light-dark()` would merge them, but Safari 16.4 is in the browser matrix (ADR-0031) and lacks it. The OS-dark block stays (ADR-0021). |
| First-visit preload   | 5,782 / 2,701 of 6,200 / 3,000       | 418 / 299             | What remains is the route-table code that every first screen needs: the table, the known station ids, `Kept`, `Arrival`, the stylesheet waits and each screen's preload list.                               |
| Map layer (gzip)      | 10,859 of 12,600                     | 1,741                 | The JetBrains Mono `@font-face` in the `home-rest` stylesheet; splitting it out adds a home-screen request.                                                                                                 |

These buckets stay below their limits with the headroom shown. The limits are unchanged and are not raised without an ADR, by the rule above. Growth in these buckets must cut bytes first.

## Amendment 2026-12-17 (planning#307): the shortcut handler moves behind a lazy boundary

This partly reverses the alternative "Move the shortcut handler, the theme button or the sheet drag behind a lazy boundary: rejected". Since ADR-0037 the launcher mounts only after hydration, so a lazy launcher changes only how soon after hydration Ctrl+K responds. Ruled by the CTO on planning#307. ADR-0034's planning#307 amendment has the details: first-visit JS falls by the measured 1,488 raw bytes (the 1,490 in the table above is the earlier source-map attribution). The theme button and the sheet drag stay in the entry for the original reason: a press there would wait on a fetch. No limit changes.

## Amendment 2026-12-22 (planning#321): two budgets

The bucket model (per-screen, deferred shell, map layer, palette, preload, worker and total lazy limits, the first-visit CSS limit, fail-closed classification and the `route-cost` check) is deleted. `bun run bundle:check` now holds two budgets (`scripts/gates/bundle-budget.ts`): the first-visit JS, unchanged at 250,000 raw / 80,000 gzip, and the total JS, every built `.js` file once, 475,000 raw / 169,000 gzip (measured 412,777 / 146,375 at 2cf256a plus 15 percent, rounded up to the next thousand). Why: the owner ruled on 2026-12-21 to delete tooling that does not stop real harm; the per-chunk limits recorded sizes rather than bounding load time, and the first-visit budget, the only limit with a performance basis, stays. The rule above holds for both budgets: a limit changes only through an ADR that names the performance reason. The `route-cost` signal on per-route first-visit growth (a fixture route had to add under 100 raw bytes, `MAX_GROWTH.firstVisit`) is gone too: the 250,000 / 80,000 aggregate is now the only first-visit guard. The gate still fails closed when `index.html` loads a head script the build lacks or the app registers `/sw.js` and the build has none. Cost if wrong: a lazy screen can grow inside the total budget without a per-screen signal, and a route can add first-visit bytes unnoticed until the aggregate fills.
