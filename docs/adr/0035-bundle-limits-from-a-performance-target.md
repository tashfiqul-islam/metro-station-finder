# ADR-0035: Bundle limits come from a performance target, with headroom, and change only by ADR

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

We will size every limit from the 2,500 ms LCP target on the Slow 4G profile, give each one at least 15 percent headroom over its measured size, and allow a limit to change only through an ADR that names the performance reason.

1. Derived budget, LCP path, binding (gzip at 204,800 bytes per second, 1,638.4 Kbps read as thousands of bits, the lower reading). 2,500 ms less 450 ms of connection set-up (DNS, TCP and TLS 1.3, one RTT each), 150 ms for the HTML, 150 ms for each of the two request waves and 584 ms of main thread leaves 1,016 ms of transfer: 208,000 gzip bytes. Less the HTML (1,000) and the font (34,704): 172,000 gzip bytes for first-visit JS, first-visit CSS and one screen's bucket (which holds the preload). Raw bytes cost main-thread time. The raw budget assumes every LCP-path gzip limit is full: the transfer then takes 815 ms, 785 ms is left for the main thread, 1.34 times today's 584 ms, so the raw budget is 1.34 times today's 354,798 raw on the path: 476,000.
2. Derived budget, a load after first paint (a screen change, the first palette opening, the deferred shell and map layer after first paint, the worker's precache after load and idle): Inferred and non-binding. LCP does not apply to these loads, and the 584 ms main-thread figure was measured on the first load, not on them. As an order of magnitude only, one RTT plus that allowance at the same rate gives (2,500 − 150 − 584) ms × 204.8: 361,000 gzip bytes, and 354,000 raw, the raw the 584 ms covers today. The precache also downloads the JetBrains Mono font (40,404). For these buckets the binding control is the change rule below, and a raise names an interaction or load-time reason, not this number.
3. A bucket's derived budget is its load's budget less the other buckets on that load at their limits. The limit is the measured size plus 15 percent, rounded up to the next hundred, or the derived budget if that is lower. Every limit below is the 15 percent value; no bucket is over its derived budget.
4. The gzip and raw budgets are separate bounds: gzip bounds transfer time and raw bounds main-thread time. Where a derived gzip figure is above the raw one (the after-paint rows), the gzip figure cannot bind, because a file's gzip size is never above its raw size; the raw figure is the tighter of the two.

| Bucket              | Measured at 3e480e8 | Derived budget, raw / gzip (others at their limits)                                                         | Limit            | Was              |
| ------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------- | ---------------- | ---------------- |
| First-visit JS      | 249,239 / 79,384    | 354,500 / 132,100, binding (LCP path less the CSS and screen limits)                                        | 286,700 / 91,300 | 250,000 / 80,000 |
| First-visit CSS     | 19,835 / 5,084      | 90,700 / 46,700, binding (LCP path less the JS and screen limits)                                           | 22,900 / 5,900   | 20,000 / 6,000   |
| First-visit preload | 5,948 / 2,802       | inside every screen's bucket, so bounded by the per-screen limit, 98,600 / 34,000                           | 6,900 / 3,300    | 6,200 / 3,000    |
| Each screen         | 85,724 / 29,552     | 166,400 / 74,800, binding for a deep link (LCP path less the first-visit limits); a screen change: as below | 98,600 / 34,000  | 108,900 / 36,700 |
| Deferred shell      | 36,159 / 15,581     | 293,200 / 337,100, Inferred, non-binding (after-paint load less the map layer and palette limits)           | 41,600 / 18,000  | 36,200 / 15,600  |
| Map layer           | 28,445 / 10,906     | 284,400 / 331,700, Inferred, non-binding (after-paint load less the shell and palette limits)               | 32,800 / 12,600  | 28,500 / 11,000  |
| Palette             | 24,272 / 9,825      | 279,600 / 330,400, Inferred, non-binding (after-paint load less the shell and map layer limits)             | 28,000 / 11,300  | 24,300 / 9,900   |
| Total lazy          | 232,577 / 83,545    | no raw bound / 320,500, Inferred, non-binding (the precache load less the mono font)                        | 267,500 / 96,100 | 232,600 / 83,600 |
| Worker              | 5,415 / 2,440       | 354,000 / 361,000, Inferred, non-binding (one load after load and idle)                                     | 6,300 / 2,900    | 6,000 / 2,800    |

- Each screen is measured on Nearby, the largest. The LCP-path limits hold together: 286,700 + 22,900 + 98,600 = 408,200 raw of 476,000, and 91,300 + 5,900 + 34,000 = 131,200 gzip of 172,000. With all three full the model gives 2,387 ms. The after-paint limits hold together too: deferred shell, map layer and palette at their limits are 102,400 raw / 41,900 gzip; total lazy at its limit plus the mono font is 136,504 gzip.
- Total lazy has no raw bound: the precache downloads and stores files without running them, so it costs transfer, not main-thread time.
- Headroom only: the limits of the after-paint buckets (deferred shell, map layer, palette, total lazy, worker) are measured plus 15 percent with no binding performance basis; their derived figures only show that the limits are far from any load-time problem.
- A limit changes only in a pull request that adds an ADR, or an amendment to this one, that names the performance reason: for an LCP-path bucket, the LCP; for an after-paint bucket, the interaction or load time it protects. The ADR shows that the new limit fits its load's derived budget with every other bucket on that load at its limit, not at its measured size. "It no longer fits" is not a reason. A new screen adds no limit and needs no edit while the total lazy ceiling has room; when it does not fit, its pull request cuts bytes or brings that ADR.
- When a bucket fails, `bun run bundle:check` prints, after the failures: `Cut bytes first: move code that the first paint or the failing load does not need behind a lazy boundary, or delete it. A limit changes only through an ADR that names the performance reason (ADR-0035).`

## Consequences

- Easier: each bucket has room for a normal ticket; the failure tells the author to cut before anything else, and the numbers trace to one target and one profile.
- Harder: a limit can no longer follow a feature; a raise is an ADR with a performance argument.
- First-visit JS gains 36,700 raw / 11,300 gzip of limit, and the per-screen limit falls by 10,300 / 2,700: the LCP path's total limit rises from 378,900 / 122,700 to 408,200 / 131,200, still inside the derived 476,000 / 172,000.
- Inferred: the main-thread figure comes from one development machine, and Lighthouse's 4x is a rough phone estimate; a slower phone or a slower network than Slow 4G misses 2,500 ms well before these limits. Brotli at the edge would make the transfer smaller than gzip (Unverified). Revisit the derivation when real-user p75 LCP from `/api/vitals` exists, or when the lab profile changes.
- Measured at the current size (planning#240): the built client was served gzip-encoded by a throwaway local server, with Maps and `/api` blocked, on Chromium; figures are medians.
  - Lab profile (Desktop Chrome, no throttling, `playwright.config.ts:22-27`), 11 runs: LCP was 424 ms, 2,076 ms under the 2,500 ms threshold. The slowest of three interactions (the theme button, Ctrl+K, Escape) took 40 ms, 160 ms under the 200 ms INP threshold. That figure is an INP proxy, not the p98 of real sessions.
  - Lighthouse's DevTools-throttling preset (562.5 ms per-request latency, 1,474.56 Kbps, 4x CPU; 412 px mobile), 7 runs: LCP was 5,788 ms and the slowest interaction took 80 ms.
  - On that preset the app misses 2,500 ms today whatever the byte budget. Its 176,799 transferred bytes take about 960 ms; most of the rest is the four or five request waves at 562.5 ms each.
  - The LCP-path budget above holds only under Lighthouse's simulated model (150 ms RTT, connections reused). On the slower preset, cutting request waves moves LCP; cutting bytes does little.
- Not covered, as before: third-party scripts (the Google Maps script) and fonts beyond the two subtracted above.

## Alternatives considered

- Keep the rounding rule: rejected by the ticket; it turns each limit into a record of the current size.
- Set every limit at its derived budget: rejected; the first-visit JS limit would be 354,500 raw and the gate would stop catching growth for months. The derived budget is the cap a later ADR may raise a limit towards, not the limit.
- Split the LCP path budget across buckets by today's shares: rejected; it gives every bucket the same 14 percent headroom whatever its growth, and the subtraction above states what each bucket can take on its own.
- Move the shortcut handler, the theme button or the sheet drag behind a lazy boundary to shrink the entry: rejected; each changes what a rider can do in the moment before its chunk arrives, and the ticket keeps behaviour.

## Confirmation

- `scripts/gates/bundle-budget.test.ts`: every limit is pinned to the table above, and a bucket over its limit prints the cut-bytes-first line once after the failures, while a fail-closed manifest error does not.
- `bun run build`, then `bun run bundle:check`, on the real build; `e2e/web-vitals-lab.e2e.ts` keeps the 2,500 ms LCP in the lab.
