# ADR-0035: Bundle limits change only by ADR; no first-visit raise while LCP misses its target

- Status: Accepted
- Date: 2026-12-15

## Context

Bundle limits had been raised to each feature's measured size, rounded up to the next hundred, so every bucket sat at 87 to 100 percent and the limits recorded size rather than bounding load time. The performance target is the Core Web Vitals "good" LCP, 2,500 ms (`LCP_LIMIT_MS` in `scripts/smoke/vitals-lab.ts`), measured on Lighthouse's DevTools Slow 4G preset (562.5 ms latency, 1,474.56 Kbps down, 4x CPU). React and react-dom alone are about 218,000 raw bytes of the 250,000 first-visit JS limit.

## Decision

- A limit changes only in a pull request that adds an ADR, or an amendment, naming the performance reason: LCP for a first-visit bucket or a screen on a deep link, interaction or load time for an after-paint bucket. The ADR shows the new limit fits its load's budget with every other bucket on that load at its limit. "It no longer fits" is not a reason.
- A first-visit limit is never raised while the measured throttled LCP misses 2,500 ms.
- Limits without a performance basis are tripwires: measured size plus 15 percent, rounded up to the next hundred. The first-visit JS, CSS and preload limits stay below that.
- A new screen adds no limit; when the total lazy ceiling has no room, its pull request cuts bytes or brings an ADR.
- When a bucket fails, `bun run bundle:check` prints the `CUT_BYTES_FIRST` line: move code the failing load does not need behind a lazy boundary, or delete it.
- The exact limits are in `scripts/gates/bundle-budget.ts`; the bucket model is [ADR-0029](0029-bundle-budget-model-v2.md).
- The theme button and the sheet drag stay in the entry, because a press would otherwise wait on a fetch. The palette launcher is lazy ([ADR-0034](0034-command-palette.md)).

## Consequences

- The lazy buckets have room for a normal ticket; the first visit has almost none, so first-visit growth must cut bytes.
- Known buckets near their limit: first-visit JS (React's size), first-visit CSS raw (three theme blocks, because Safari 16.4 lacks `light-dark()`, [ADR-0031](0031-browser-support-matrix.md)), the first-visit preload, and the map layer gzip.
- The throttled lab check now meets the target ([ADR-0037](0037-prerender-home-screen-and-hydrate.md)). Revisit when real-user p75 LCP from `/api/vitals` exists.
- Fonts and third-party scripts are not counted.

Enforced by: `scripts/gates/bundle-budget.test.ts` (limits pinned, cut-bytes-first line), `bun run bundle:check`, `e2e/web-vitals-lab.e2e.ts`.
