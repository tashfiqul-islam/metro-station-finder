# ADR-0031: Browser support matrix

- Status: Accepted
- Date: 2026-12-13

## Context

[ADR-0014](0014-language-level-and-worker-types.md) left the web build on Vite's default target, so the supported browsers moved with each Vite major without a recorded decision. Most users are on Android phones in Dhaka, so Chromium browsers (Chrome for Android, WebView, Samsung Internet) matter most; no traffic data exists yet. The design handoff assumes a Baseline 2023 floor ([ADR-0021](0021-design-foundation-styling.md)).

## Decision

We support the browsers in Baseline Widely Available on 2026-01-01, written out as an explicit matrix.

- Targets: `chrome111`, `edge111`, `firefox114`, `safari16.4`, `ios16.4`.
- `apps/web/vite.config.ts` sets the client environment's `build.target` from `scripts/build/browser-targets.ts` (`BROWSER_TARGETS`); `build.cssTarget` follows it. The Worker environment keeps the target `@cloudflare/vite-plugin` sets.
- Android Chromium browsers are covered by the `chrome111` floor. Features newer than the matrix (view transitions, `text-wrap`) stay feature-detected or decorative. A feature outside the matrix that would break a task needs a fallback or a change to this ADR.
- The client build has no modulepreload polyfill (`modulePreload: { polyfill: false }`). Firefox 114 and Safari 16.4 to 16.x lack `modulepreload` and fall back to `<link rel="preload">`; at worst a lazy chunk's imports arrive one round trip later.
- The language level stays as ADR-0014 sets it.

## Consequences

- The matrix changes only by editing this ADR and `browser-targets.ts` together, not by a Vite upgrade.
- Firefox 114 to 120 lack `:has()`, so the segmented control and theme cards lose their selected-state styles there; the controls still work.
- Safari 16.4 lacks `light-dark()`, so the CSS keeps separate theme blocks.
- Revisit when real-user browser data exists, when a feature outside the matrix becomes required, or at each Vite major.

Enforced by: `scripts/build/vite-config.test.ts` (client target equals `BROWSER_TARGETS`, no target in the Worker environment, no modulepreload polyfill); whether a feature in use is inside the matrix is review only.
