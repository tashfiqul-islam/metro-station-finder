# ADR-0036: Preload the home screen, draw the first screen without its lazy boundary, and add a Slow 4G LCP tripwire

- Status: Accepted
- Date: 2026-12-15
- Ticket and specification: metro-station-finder/planning#244, no separate specification. Amends [ADR-0035](0035-bundle-limits-from-a-performance-target.md) and [ADR-0029](0029-bundle-budget-model-v2.md): adds the "Home screen preload" first-visit bucket. No existing limit value changes. The 2,500 ms target is **not met**; planning#244 stays open for it.

## Context

ADR-0035 measured LCP 5,788 ms on Slow 4G. planning#244 asked for a repeatable lab measurement, a breakdown, cuts that measurably help, and a gate.

### Profile

Context7-verified (Lighthouse `docs/throttling.md`, read 2026-12-15): request-level throttling over the Chrome DevTools Protocol uses Lighthouse's **DevTools throttling** Slow 4G preset. That preset is 562.5 ms request latency, 1,474.56 Kbps down, 675 Kbps up and a 4x CPU slowdown (`Emulation.setCPUThrottlingRate`). The 150 ms / 1,638.4 Kbps figures are the **simulated** (Lantern) preset, a TCP-level model. Applied through CDP, those figures understate the delay, so this ADR's figures and gate use the DevTools preset. Figures measured with 150 ms during the work appear below only as an understated reference.

### Method

- The built app (`vite build` with the smoke key) on `vite preview`, opened at `/` in Chromium (Playwright 1.66.0).
- Each load is cold: a new context, service workers blocked, Pixel 7 viewport (412 px). Throttling: `Network.emulateNetworkConditions` and `Emulation.setCPUThrottlingRate` with the preset above, for the page's whole life.
- LCP is the last `largest-contentful-paint` entry once the page has been quiet for 500 ms. CLS is the web.dev session-window score of the same load. Each figure is the median of 7 loads.
- `vite preview` sends JS and CSS uncompressed. The Cloudflare edge compresses for a browser that accepts it (Context7-verified, Workers docs), so loads go through `scripts/smoke/gzip-proxy.ts`, which gzip-encodes text responses.
- `vite preview` speaks HTTP/1.1 with six connections per host. The edge speaks HTTP/2 or HTTP/3. With 562.5 ms per request and about 28 requests, the local figure includes several serial rounds that the edge does not have.

### Where the time went at a185df4 (breakdown at 150 ms, one traced load; the waves are the same on the DevTools preset, each wave about 412 ms dearer)

| Step                                                                                     | Time (ms from navigation) |
| ---------------------------------------------------------------------------------------- | ------------------------- |
| HTML received                                                                            | about 180                 |
| Wave 1: entry (79 KB gzip), first-visit CSS, font (35 KB), route table, theme-boot       | 234 to 1,035              |
| Entry evaluation and first render (shell and a silent pending box)                       | to about 1,200; FCP 1,300 |
| Wave 2, after the entry runs: Nearby's chunks and CSS, the deferred shell, the map layer | 1,161 to about 2,300      |
| React's reveal hold (below), then the Nearby screen; LCP element `p.consent`             | 2,456 to 2,848            |

- Main thread (Chromium trace, 4x): entry evaluation 41 ms, first render about 70 ms, Nearby evaluation 38 ms. Script is not the bottleneck; request waves are.
- Repo-verified (`react-dom` 19.3.1, `cjs/react-dom-client.production.js:12185` and `:10811`): a commit on a retry lane, which is how a resolved Suspense boundary is revealed, is held until 300 ms after the most recent fallback anywhere in the tree. A lazy boundary always suspends on its first render, so the first screen waited up to 300 ms although its chunk was in.

## Decision

1. **Preload the home screen.** `scripts/build/route-table-preload.ts` adds the home screen (`src/features/nearby/Nearby.tsx`, the route at `/`) and its static imports as `modulepreload`, and their stylesheets as `preload as="style"`, beside the route table. Wave 2 joins wave 1.
2. **Draw the first screen without its lazy boundary.** `AppRoutes` (`src/AppRoutes.tsx`) loads the first route's screen itself and shows the page's one pending status until that import settles. `Kept` then draws the loaded screen directly, so its commit is not a held retry. Later routes, a failed import, and a screen mounted before its import settled keep their lazy boundaries. The screen replaces the same pending box the lazy boundary showed, so nothing new flashes; measured CLS is 0.0007 or less on every load.
3. **A first-visit bucket for the home screen preload, with no hidden bytes.** The home screen's preloaded scripts and stylesheets download on every first visit, so they get their own first-visit bucket, "Home screen preload". The limit is 91,800 raw / 30,800 gzip: the measured 79,764 / 26,727 plus 15 percent, rounded up to the next hundred. ADR-0035 lets a first-visit limit change only through an ADR that names the performance reason. Here the reason is the measured LCP gain below: 5,756 to 4,704 ms on the DevTools preset. Those files still count in the Nearby screen bucket too. "First-visit preload" keeps counting the route table's closure against its unchanged 6,200 / 3,000. `htmlPreloads` reads `modulepreload` links and `preload` links of scripts and stylesheets. A preload belonging to neither the route table nor the home screen fails `bundle:check` (`PRELOAD_OUTSIDE`). First-visit JS still fits: 249,550 / 79,515 of 250,000 / 80,000.
4. **A tripwire, not the target.** `e2e/web-vitals-lab.e2e.ts` runs seven loads by the method above. It fails when the median exceeds `THROTTLED_TRIPWIRE_MS`, 5,180 ms: the measured 4,704 ms plus 10 percent, rounded up to the next 10 ms (`scripts/smoke/vitals-lab.ts`). It also fails when any load's CLS exceeds 0.1, when a load reports no LCP, or when fewer than seven loads ran. Lower the tripwire as LCP improves; raise it only through an ADR. It runs in the `vitals-lab` invocation on one worker, once per CI run that builds, in about 50 seconds.

### Results (7 loads each, gzip, same test)

| Profile                                                            | Before (a185df4)       | After                                      |
| ------------------------------------------------------------------ | ---------------------- | ------------------------------------------ |
| **DevTools Slow 4G** (562.5 ms, 1,474.56 Kbps, 4x), `vite preview` | 5,756 ms (5,716–5,824) | **4,704 ms** (4,684–4,728); max CLS 0.0007 |
| DevTools Slow 4G, Cloudflare preview (HTTP/2 or 3)                 | not measured           | see the pull request                       |
| Simulated figures through CDP (150 ms, 1,638.4 Kbps), understated  | 2,408 ms               | 1,664 ms                                   |

- The tripwire fails on a185df4 (5,756 > 5,180 ms) and passes on this change.
- Preloading alone (at 150 ms) gave about half the gain; removing the reveal hold gave the rest.

### Tried and not kept

- Font preload removed: no gain (1,692 against 1,660 ms at 150 ms); the LCP text uses Hanken Grotesk and would swap after paint. Kept.
- `startTransition` around the route table state: within noise; the hold remained. Dropped.
- Also preloading the section nav: worse. Dropped.
- Inline critical CSS: not tried; `docs/agents/ui.md` forbids `<style>` and inline styles (CSP).
- Static HTML for the LCP text: not done. One `index.html` serves every path, so a deep link would paint Nearby's text first.

## Consequences

- Easier: LCP fell by about 1 s on the DevTools preset, and a return of the second wave or the reveal hold fails a pull request.
- Accepted trade-off: a deep link to another screen also downloads the home screen preload (79,764 raw / 26,727 gzip). One `index.html` serves every path, so this cannot be limited to `/`. `/fare` was not slower when measured at 150 ms (2,160 ms against 2,212 ms without the preloads), because its screen is drawn directly too. It was not re-measured on the DevTools preset.
- Not met: 2,500 ms on the DevTools preset. Remaining levers, Inferred: fewer requests on the first path (about 28 today), since each pays 562.5 ms over HTTP/1.1; and React itself. Preact with `preact/compat` would remove most of React's 218 KB raw (about 70 KB gzip) from the entry. That is about 380 ms of transfer at 1,474.56 Kbps. It is Unverified (nothing installed), needs `Activity` and the other React 19 APIs the app uses, and needs its own ADR with the owner.
- The home screen is named in two places, the plugin's `HOME_SCREEN` pattern and the gate's `HOME_SCREEN` bucket. If the route at `/` changes, both change; the build fails if the module is gone.

## Alternatives considered

- Gate at 2,500 ms on the DevTools preset: rejected; it would fail today (CTO ruling on the pull request).
- Gate with the simulated figures through CDP: rejected; Lighthouse's docs pair CDP throttling with the DevTools preset.
- Gate on uncompressed `vite preview` responses: rejected; no rider receives them.
- Raise the first-visit preload limit to hold the home screen: rejected; ADR-0035 rules out first-visit raises, and those files already have a limit.

## Confirmation

- `e2e/web-vitals-lab.e2e.ts` (throttled test) and `scripts/smoke/vitals-lab.test.ts`: the tripwire, the CLS check, the preset and the threshold arithmetic.
- `scripts/build/route-table-preload.test.ts`: the home screen's chunks and stylesheets are preloaded; a missing home screen fails the build.
- `scripts/gates/bundle-budget.test.ts`: the home screen preload limit is pinned. The home screen's scripts and stylesheets count in that bucket and in their screen bucket, and a font preload is not listed. A module or style preload of any other screen fails closed.
- `apps/web/src/AppRoutes.firstscreen.test.tsx`: a first screen whose chunk is in never shows its pending status (on a185df4 it does).
- `e2e/route-table-preload.e2e.ts`: the built HTML preloads the home screen, and Chromium requests it before the entry has downloaded.

## Amendment 2026-12-15: fewer first-screen requests (planning#244)

- Context: on the DevTools preset over `vite preview`'s HTTP/1.1, the first path at 9b364ca was 31 requests: theme-boot, the font, the entry and its stylesheet, the route table, and 26 files of the home screen, most under 1.2 KB. Six connections took them in eight request waves, and Nearby's last chunk was requested about 4,000 ms after navigation. Waiting for a connection, not bytes, was most of the LCP.
- Decision: `apps/web/vite.config.ts` gives the client build three Rolldown `codeSplitting` groups (Rolldown 1.4.0).
  - `home-shared` holds the modules and stylesheets only screens share with Nearby.
  - `home-small` holds small modules and `empty-rest.css`, which the palette or the deferred shell also use.
  - `home-rest` holds `button-rest.css` and `fonts-mono.css`, which the map layer or the palette also use. It is a separate group because the map layer needs only it: one merged group measured 12,380 / 12,600 gzip in the map layer bucket, against 11,299 with two.
  - The palette, the map layer, the deferred shell, every screen and the station data keep their own chunks. `src/online.ts` keeps its own chunk: `e2e/station-picker.e2e.ts` allows the `offline` event name only in a chunk named `online-*`.
  - The first path is now 17 requests in four waves.
- Side effect, Rolldown 1.4.0: any group moves React's JSX runtime and `src/privacy.ts` out of the entry into two small first-visit chunks; `experimental.chunkOptimization` does not change that. That cost about 450 gzip bytes, and CI measured first-visit JS at 80,010 of 80,000. The limit was not raised. The cut is the one-line header comment of `public/theme-boot.js`, deleted outright (ADR-0021, `docs/agents/ui.md` and `src/theme/theme.ts` already document the script): 63 raw / 47 gzip bytes of first-visit JS, and no bytes moved elsewhere. First-visit JS is now 249,566 / 79,963 on the smoke-key build, the build CI checks.
- Execution order: Rolldown's types recommend `output.strictExecutionOrder: true` with `includeDependenciesRecursively: false`. It is not set. With it, Rolldown wraps every module, adds a runtime chunk and makes the route table a non-facade chunk, so the build fails (`scripts/build/route-table-preload.ts`), and first-visit JS would be about 252,100 / 81,300. Without it, order is safe here:
  - the build reports no circular chunk, and the manifest has no static import cycle;
  - no grouped module has a module-level effect outside the module (declarations and pure initialisers, such as `stored(...)` and the module state in `preferences/pace.ts`; DOM access only inside functions), and cross-chunk reads at module level (such as `station-picker/copy.ts` reading `stopText`) are ordered because there is no chunk cycle;
  - CSS cascade, compared by loading `/` from the base (9b364ca) and grouped builds in Chromium: both load the same 458 rules, and the computed style of every one of the 211 elements in `#root` is identical (all properties, compared as sorted sets) at 412 px light and dark and 1,280 px light. The rule order changes; the four reordered pairs that share a class and a property (`.listbox[hidden]`/`.listbox`, `.search .search__input:focus-visible` against `.search` and `.search__input:focus-visible`, `.result .result__links`/`.result__links`) all differ in specificity, so their order cannot change which wins.
- Tripwire: `THROTTLED_TRIPWIRE_MS` is lowered from 5,180 to 3,590 ms, by Decision 4's method applied to the highest hosted CI median. Hosted medians (`Build and smoke (1/3)`, 7 loads each): 3,184 ms (3,164 to 3,204) at 876f5e2, Quality run 49413530014; 3,256 ms (3,244 to 3,276) at 7dad426, run 49417407022 attempt 1; 3,216 ms (3,184 to 3,244) at 7dad426, run 49417407022 attempt 2. A first value of 3,510 ms came from the first sample alone; the second exceeded 3,191 ms (3,510 / 1.1), so the value was re-derived: 3,256 ms plus 10 percent, rounded up to the next 10 ms. A return to the ungrouped first path (4,704 ms at this ADR's head, about 5 s locally) fails it.
- Results (`--vitals-lab`, 7 cold loads, same machine, adjacent runs): median 4,988 ms (4,604 to 5,128) before, 3,344 ms (2,984 to 3,776) after. The "before" is above Decision 4's 4,704 ms because these runs shared the machine with other load; each pair was run back to back. No limit or gate changes beyond the lower tripwire. The 2,500 ms target is still not met.

## Amendment 2026-12-15: the first screen as HTML (planning#244)

[ADR-0037](0037-prerender-home-screen-and-hydrate.md) prerenders `/` at build time and hydrates it, which this ADR had listed as "not done" because one `index.html` served every path. Each other route now has its own unrendered page, so a deep link does not paint the home screen. The home screen's preloaded stylesheets are linked as stylesheets in `index.html` and still count in the "Home screen preload" bucket; Decisions 1 to 4 are otherwise unchanged. ADR-0037 also removes the JSX runtime and `privacy.ts` first-visit chunks that the amendment above described, with an `app` group of the entry's static graph. The tripwire falls from 3,590 ms to 2,500 ms, the target itself: the hosted median of that change was 1,956 ms (1,928 to 1,976, `Quality gates` run 49608520577). The 2,500 ms target is met on this preset; planning#244 closes with it.
