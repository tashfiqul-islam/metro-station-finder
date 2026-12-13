# ADR-0031: Browser support matrix

- Status: Accepted
- Date: 2026-12-13
- Ticket and specification: planning#171 (slice of planning#181), no separate specification

## Context

[ADR-0014](0014-language-level-and-worker-types.md) left the web build on Vite's default target and promised a browser support matrix before the web, core or contracts language level is raised. No matrix was written, so the browsers the app supports were whatever the installed Vite major chose.

- Users are mostly on Android phones in Dhaka (owner statement in the ticket brief), so Chrome for Android, Android WebView and Samsung Internet (all Chromium) matter most. No traffic data is recorded yet; the share of each browser is Unknown.
- Vite 8.4.2's default `build.target`, `'baseline-widely-available'`, expands to `chrome111`, `edge111`, `firefox114`, `safari16.4` and `ios16.4`: the browsers in Baseline Widely Available on 2026-01-01, a date Vite fixes per major (Repo-verified: `ESBUILD_BASELINE_WIDELY_AVAILABLE_TARGET` in `node_modules/vite/dist/node/chunks/node.js`; Context7-verified: Vite `build.target` docs). Vite transforms syntax only and adds no polyfills; `build.cssTarget` defaults to `build.target`, and Lightning CSS lowers CSS (for example nesting) for it.
- Platform features the app uses (Repo-verified by `grep` over `apps/web/src`):
  - `color-mix()` (fare map, roundel): Baseline Widely available since May 2023 (Web-verified, MDN).
  - `dvh` (sheet heights, place search list): Baseline Widely available (Web-verified, MDN `<length>`); first versions Chrome 108, Safari 15.4, Firefox 101 (Unverified: MDN's table did not render).
  - `:has()` (segmented control and theme card selected state): Baseline Widely available since December 2023 (Web-verified, MDN); Chrome 105 and Safari 15.4 but Firefox only from 121 (Unverified versions), so Firefox 114 to 120 lose those selected-state styles.
  - `document.startViewTransition` (theme reveal): Baseline 2025, newly available since October 2025 (Web-verified, MDN). It is feature-detected in `src/theme/reveal.ts` and `ThemeToggle.tsx`; without it the theme switches instantly.
  - `text-wrap: balance | pretty` and `requestIdleCallback`: progressive enhancement; the vitals code has a timer fallback for `requestIdleCallback`.
  - The JavaScript library level is ES2022 (`apps/web/tsconfig.json`), inside every target above.
- The design handoff assumes a Baseline 2023 floor ([ADR-0021](0021-design-foundation-styling.md)), which these targets match (Chrome 111 and Safari 16.4 both shipped in March 2023).

## Decision

We will support the browsers in Baseline Widely Available on 2026-01-01, written out as an explicit matrix rather than left to Vite's moving default.

- Targets: `chrome111`, `edge111`, `firefox114`, `safari16.4`, `ios16.4`.
- `apps/web/vite.config.ts` sets the client environment's `build.target` (`environments.client.build.target`) to these targets through `scripts/build/browser-targets.ts`; `build.cssTarget` follows it. The Worker environment keeps the target `@cloudflare/vite-plugin` sets (`es2026`): a top-level `build.target` would be merged into it (Repo-verified with `resolveConfig`).
- Chromium-based Android browsers (Chrome for Android, WebView, Samsung Internet) are covered through the `chrome111` engine floor. Features newer than the matrix (view transitions, `text-wrap`) stay feature-detected or purely decorative. A feature that the matrix lacks and that would break a task needs a fallback or a change to this ADR.
- The language level stays as ADR-0014 sets it; this matrix is the input that ADR asked for before raising it.

## Consequences

- The output does not change today (the targets equal Vite 8's default), but a Vite major that moves its default no longer moves the supported browsers silently: the matrix changes only by editing this ADR and `browser-targets.ts` together.
- Firefox 114 to 120 render the segmented control and theme cards without the `:has()` selected-state styles; the controls still work. Accepted because Firefox is a small share on Android phones (Inferred) and Firefox 121 shipped in December 2023.
- Revisit when real-user browser data exists (the vitals beacon carries no user agent today), when a feature outside the matrix becomes required, or at each Vite major.

## Alternatives considered

- Keep Vite's default `'baseline-widely-available'`: the same output today, but the matrix would move with each Vite major without a recorded decision, which is what ADR-0014 asked to avoid.
- A newer floor such as Baseline 2024 (`light-dark()`, Firefox 121 for `:has()`): smaller CSS, but it drops older Android WebViews and Samsung Internet versions that low-cost phones keep longer, with no traffic data to justify it.
- An older floor with polyfills (for example `@vitejs/plugin-legacy`): more bytes in a first visit with 574 raw and 815 gzip bytes of headroom after planning#171 (`bun run bundle:check`, [ADR-0029](0029-bundle-budget-model-v2.md)), for browsers we have no evidence of.

## Confirmation

`scripts/build/browser-targets.test.ts` (in `bun run check`) fails when the `Targets` line above and `BROWSER_TARGETS` differ; `scripts/build/vite-config.test.ts` resolves the real Vite config and fails when the client target is not `BROWSER_TARGETS` or when a browser target reaches the Worker environment. Whether a feature in use is inside the matrix is `None (policy)`: review checks it.

## Note 2026-12-13 (planning#185): no modulepreload polyfill

- CTO ruling: `apps/web/vite.config.ts` sets `environments.client.build.modulePreload: { polyfill: false }` (client only, like the target and the manifest since planning#182) (Context7-verified, vite.dev build options: the polyfill can be disabled with `{ polyfill: false }`). It saves 534 raw / 231 gzip bytes of first-visit JS.
- Cost: of the matrix, only Firefox 114 and Safari 16.4 to 16.x lack `modulepreload`. Vite's preload helper then falls back to `<link rel="preload">` (Repo-verified in the built entry). Whether those browsers reuse that preload for the module fetch is Unverified; at worst they fetch a lazy chunk's imports serially, one extra round trip. Behaviour is unchanged.
- Confirmation: `scripts/build/vite-config.test.ts` fails when the resolved client config injects the polyfill.
