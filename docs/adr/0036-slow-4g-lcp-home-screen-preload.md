# ADR-0036: Preload the home screen, draw the first screen without its lazy boundary, and gate LCP on Slow 4G

- Status: Accepted
- Date: 2026-12-15
- Ticket and specification: metro-station-finder/planning#244, no separate specification; the ticket's acceptance criteria are the contract. Amends [ADR-0035](0035-bundle-limits-from-a-performance-target.md) (the first-visit preload bucket, and the open LCP gap) and the first-visit preload row of [ADR-0029](0029-bundle-budget-model-v2.md). No limit value changes.

## Context

ADR-0035 measured LCP 5,788 ms on Slow 4G, more than twice the 2,500 ms target. planning#244 asked for a repeatable lab measurement, a breakdown, cuts that measurably help, and a gate.

### Method

- The built app (`vite build` with the smoke key), served by `vite preview`, opened at `/` in Chromium (Playwright 1.66.0) with a new context per load (empty cache, service workers blocked) and the Pixel 7 viewport, 412 px wide.
- Throttling through the Chrome DevTools Protocol, for the page's whole life: `Network.emulateNetworkConditions` with 150 ms latency, 1,638.4 Kbps down and 750 Kbps up, and `Emulation.setCPUThrottlingRate` 4. These are Lighthouse's mobile "Slow 4G" figures (Context7-verified, Lighthouse `docs/throttling.md`). Google hosts blocked.
- LCP: the last `largest-contentful-paint` entry once the page has been quiet for 500 ms. The figure is the median of 7 to 9 loads.
- Encoding: `vite preview` sends JS and CSS uncompressed. The Cloudflare edge compresses responses for a browser that accepts it (Context7-verified, Workers docs "How the Accept-Encoding header is handled"), and ADR-0035 also measured gzip. Both are reported; "gzip" means a front that gzip-encodes text responses (`e2e/gzip-proxy.ts`).

### Where the time went at a185df4 (gzip, median of 7: 2,732 ms, range 2,456 to 2,848)

| Step                                                                                               | Time (ms from navigation) |
| -------------------------------------------------------------------------------------------------- | ------------------------- |
| HTML received                                                                                      | about 180                 |
| Wave 1: entry (79 KB gzip), first-visit CSS, font (35 KB), route table, theme-boot                 | 234 to 1,035              |
| Entry evaluation and first render (shell and a silent pending box)                                 | to about 1,200; FCP 1,300 |
| Wave 2, after the entry runs: Nearby's chunks and CSS, beside the deferred shell and the map layer | 1,161 to about 2,300      |
| React's reveal hold (below), then the Nearby screen; LCP element `p.consent`                       | 2,456 to 2,848            |

- Uncompressed (`vite preview` as is): median 3,376 ms (7 loads, 3,360 to 3,464); the entry alone (249 KB) takes until 1,919 ms.
- Main thread (Chromium trace, 4x): entry module evaluation 41 ms, first render about 70 ms, Nearby evaluation 38 ms. The main thread is not the bottleneck.
- Repo-verified (`react-dom` 19.3.1, `cjs/react-dom-client.production.js:12185` and `:10811`): a commit on a retry lane, which is how a resolved Suspense boundary is revealed, is held until 300 ms after the most recent fallback was shown anywhere in the tree. A lazy boundary always suspends on its first render, and the deferred shell parts show `null` fallbacks around first paint, so the first screen waited up to 300 ms although its chunk was in (trace: 250, 211 and 126 ms timers before the commit).

## Decision

We will make three changes and keep the gate below.

1. **Preload the home screen.** `scripts/build/route-table-preload.ts` adds the home screen (the route at `/`, `src/features/nearby/Nearby.tsx`) and its static imports as `modulepreload`, and their stylesheets as `preload as="style"`, beside the route table. Wave 2 joins wave 1.
2. **Draw the first screen without its lazy boundary.** `AppRoutes` (`src/AppRoutes.tsx`) loads the first route's screen itself and shows the page's one pending status until that import settles; `Kept` then draws a loaded screen directly, so its commit is not a held retry. A screen not yet loaded when it mounts, a later route or a failed import keeps its lazy boundary, as before.
3. **Count the home screen's preloads in its screen bucket.** The first-visit preload bucket counts only the route table's closure, as its limit was set for. The home screen's files were already bounded by the per-screen limit, which exists because every screen is on the LCP path of its own link. `bun run bundle:check` fails a preload outside both (`PRELOAD_OUTSIDE`). No limit value changes.

### Results (same method, after the changes)

| Profile                                                                 | Before (a185df4)                    | After                                                       |
| ----------------------------------------------------------------------- | ----------------------------------- | ----------------------------------------------------------- |
| Slow 4G, gzip, the gate test itself                                     | 2,408 ms (7 loads, 2,356–2,476)     | 1,664 ms (7 loads, 1,620–1,740)                             |
| Slow 4G, gzip, the breakdown script                                     | 2,732 ms (7 loads, 2,456–2,848)     | 1,660 ms (9 loads, 1,596–2,388)                             |
| Slow 4G, uncompressed                                                   | 3,376 ms (7 loads, 3,360–3,464)     | 2,840 ms (9 loads, 2,780–2,876)                             |
| `/fare` deep link, gzip                                                 | not measured                        | 2,160 ms (7 loads); 2,212 ms with the home preloads removed |
| ADR-0035's DevTools profile (562.5 ms per request, 1,474.56 Kbps), gzip | 5,788 ms (ADR-0035, another server) | 4,684 ms (7 loads, 4,664–4,720)                             |

- The two gzip rows differ in harness only (the gate stubs Maps with Playwright routes; the script blocked Google hosts through CDP). Before, loads split between two outcomes, with and without the 300 ms hold, which is why the base range is wide. On the gate's own harness the base passed by 92 ms; the target is now met with 836 ms to spare.
- Preloading alone gave 2,020 ms (gzip, 9 loads); drawing the first screen directly took it to 1,660 ms.
- Uncompressed, LCP stays above the target: about 400 KB raw at 204.8 KB/s is about 2 s of transfer. The edge compresses, so the gate measures gzip.
- On the DevTools profile each request pays 562.5 ms, and `vite preview` speaks HTTP/1.1 with six connections per host, so about 28 requests cost several serial rounds. The edge serves HTTP/2 or HTTP/3, which multiplexes; this profile on this server is a worst case, not the user profile.

### Tried and not kept

- Font preload removed: 1,692 ms against 1,660 ms. The LCP text uses Hanken Grotesk; without the preload it swaps after first paint. Kept.
- `startTransition` around the route table state: about 100 ms, within noise, and the hold remained. Dropped.
- Also preloading the section nav: 2,144 ms, worse (more bytes in wave 1). Dropped.
- Inline critical CSS: not tried. The UI rules forbid `<style>` and inline styles (`docs/agents/ui.md`, CSP); the first-visit CSS is 5 KB gzip and arrives at about 320 ms, long before the entry.
- Static HTML for the LCP text and the shell: not done. The target is met without it. One `index.html` serves every path, so a deep link would paint Nearby's text first, and the static copy would have to match React's output exactly.

### Gate

`e2e/web-vitals-lab.e2e.ts`, test "planning#244 / the median LCP of cold phone loads on Slow 4G is within 2500 ms": seven loads by the method above, through `e2e/gzip-proxy.ts`. It fails when the median exceeds 2,500 ms, when a load reports no LCP or when fewer than seven loads ran (`evaluateThrottledLcp`, `scripts/smoke/vitals-lab.ts`, proven by `scripts/smoke/vitals-lab.test.ts`). It runs in the `vitals-lab` project, alone on one worker, once per CI run that builds (every pull request that is not docs-only, and every integration push). It takes about 20 seconds. The median of seven absorbs one slow load.

## Consequences

- Easier: the LCP target is met with about 840 ms of margin on the gate profile, and a regression past it fails a pull request.
- Harder: a deep link to another screen also downloads the home screen's closure (about 25 KB gzip). Measured on `/fare`, LCP did not get worse (2,160 against 2,212 ms), because that screen is drawn directly too.
- The home screen is named in two places: the plugin's `HOME_SCREEN` pattern and the gate's `HOME_SCREEN` bucket. If the route at `/` changes, both change; the build fails if the module is gone.
- Not met: ADR-0035's DevTools profile stays at 4,684 ms on `vite preview`. It was not re-measured over HTTP/2, so how much of it the edge removes is Unknown.
- Revisit when real-user p75 LCP from `/api/vitals` exists, or if first-visit JS must grow: the uncompressed figure shows how little room the transfer leaves.
- Not done: replacing React. Inferred and Unverified (no package was installed or measured): Preact with `preact/compat` instead of `react` and `react-dom` would remove most of the 218 KB raw (about 70 KB gzip) that React is in the entry, about 340 ms of transfer on this profile, for a gated LCP near 1,300 ms. It needs `Activity` and the other React 19 APIs the app uses, a new dependency and its own ADR with the owner.

## Alternatives considered

- Gate on uncompressed `vite preview` responses: rejected; no rider receives them, and the gate would fail on transfer that the edge removes.
- Gate on ADR-0035's DevTools profile: rejected for now; over `vite preview`'s HTTP/1.1 it charges 562.5 ms per request on six connections, which the edge's HTTP/2 does not.
- Raise the first-visit preload limit to hold the home screen: rejected; ADR-0035 rules out first-visit raises, and the files already have a limit, the per-screen one.
- Run the gate only on integration pushes: not needed; it takes about 20 seconds in the existing lab invocation.

## Confirmation

- `e2e/web-vitals-lab.e2e.ts` (throttled test) and `scripts/smoke/vitals-lab.test.ts`: the gate and its rules.
- `scripts/build/route-table-preload.test.ts`: the home screen's chunks and stylesheets are preloaded; a missing home screen fails the build.
- `scripts/gates/bundle-budget.test.ts`: the home screen's preloads stay out of the preload bucket and in its screen bucket; any other preload fails closed.
- `apps/web/src/AppRoutes.firstscreen.test.tsx`: a first screen whose chunk is in never shows its pending status (it shows "Loading" on a185df4).
- `e2e/route-table-preload.e2e.ts`: the built HTML preloads the home screen, and Chromium requests it before the entry has downloaded.
