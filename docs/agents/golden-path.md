# Golden path

Read when: starting a new feature, slice, adapter or screen. Copy the reference slice, nearest station from a searched place ([specification](../specifications/nearest-station-slice.md)), and explain any deviation in the PR.

## Rules

- Wiring ([ADR-0028](../adr/0028-screen-composition.md)): a screen is one `defineRoute({ path, title, params, load })` in `routes.tsx`, a lazy chunk in `AppShell`. Visited screens stay mounted under a hidden `Activity`: clean up in effects. Hand state over with `navigate`/`Link` and typed params (station ids, never a position or place). A screen has one `h1` (focused on arrival) and no `main`; storage goes through `storage.ts`.
- Flow: pure rule in `packages/core` (browser-safe, public entry only) → port and adapter in `apps/web/src/adapters/<provider>` → feature in `apps/web/src/features/<name>` → a `routes.tsx` entry. Files to copy:
  - `adapters/maps/context.ts` (the port types a feature sees, `useMaps`), `provider.tsx` (loads once), `place-search.ts` and `session.ts` (suggestions with our own session token), `routes.ts`, `libraries.ts`, `config.ts` (pinned version, key reader).
  - `features/nearest-station/NearestStation.tsx` (receives `MapsAdapter` as a prop), `copy.ts`, `format.ts`, `geolocate.ts`.
- Only `adapters/maps` imports Google libraries or touches `google.maps` and `window.google`. A feature gets the adapter by prop and reads status and routes through `useMaps()`; tests pass a fake and never load Google. Convert every Google value to a plain `Coordinate` or number before it leaves the adapter.
- Core runs in the browser, so the position and the chosen place never reach `/api/*` or a log. Device position only after a button press, with the consent line next to it.
- Cover every state: idle, loading, success, empty, geolocation denied, Maps or Places failure, Routes failure. All copy is fixed in `copy.ts`; render and log no `error.message`. A failed part shows its own `role="alert"`; the rest of the result stays. Derive a stale answer away (key the result by its inputs) instead of clearing it.
- Be frugal, the free tier is the budget: request only `location` for a place (Essentials), one `fetchFields` per selection, one route per (origin, station) pair with an in-memory cache, no retry, no request per render or keystroke of ours, and load the API only while the slice is mounted. A missing key shows the unavailable state and loads nothing.
- The key is `VITE_GOOGLE_MAPS_API_KEY`, set by the owner in the root `.env`. Never read, print or commit it. Unit tests blank it; `bun run smoke` rebuilds with `fake-key-for-tests`.
- Tests sit next to the code (Vitest, happy-dom; `vitest.config.ts` gates every file at 90% lines, functions and branches, and this slice is at 100%). The journey is `e2e/<name>.e2e.ts`: `installMapsStub` serves a fake API at the real `https://maps.googleapis.com` URL, so the enforced CSP is exercised, and aborts every other Google host. Add `expectTabReachesEveryControl` and an axe scan (the fixture runs it).
- The CSP is enforced from `apps/web/public/_headers` with exact hosts. Add a host, `'unsafe-eval'`, `blob:` or inline styles only with the message that proves the need from the owner-run `bun run smoke:live` ([runbook](maps-live-check-runbook.md)), and update `headers.test.ts` in the same PR.
- Lazy features: every slice, the landing one too (the design foundation fills the first visit), is loaded with `lazyFeature(() => import("./features/<name>/<Name>"))` from `apps/web/src/lazy-feature.tsx` (literal `import()` only). It gives a fixed `<output>` pending status and a fixed failure region (focus moves to it) with a Reload button: a reload is the recovery because a failed import may stay cached in the page (Unverified) and a deploy replaces hashed chunks. Add no copy of your own for these states, and test the feature itself without the helper. `bun run bundle:check` limits the first-visit JS to 250,000 raw / 80,000 gzip and CSS to 20,000 / 6,000, each lazy screen's static closure, the deferred shell and a total lazy ceiling, and labels each file; a static import of the feature from the entry puts it back in the first visit. A slice imports its own `<name>.css` (tokens only) and the `styles/components/*.css` it uses, so its styles load with it. Never raise a limit to pass ([ADR-0020](../adr/0020-first-visit-budget-and-lazy-features.md)). A loaded feature's own render error reaches the root `ErrorBoundary`; only a failed import shows the reload region.
- A new pattern needs an ADR ([template](../adr/0000-template.md)). A new dependency needs the owner's approval and a bundle-budget measurement (`bun run bundle:check`). A new lazy screen adds its own raw and gzip limits to `LAZY_SCREEN_LIMITS` and raises `TOTAL_LAZY_CEILING` in `scripts/gates/bundle-budget.ts`, with the owner's approval; an unclassified lazy chunk fails the gate ([ADR-0029](../adr/0029-bundle-budget-model-v2.md)).

## Enforced by

- `.dependency-cruiser.mts` rule `maps-library-only-in-maps-adapter`, proven red per import form in `scripts/policy/layering.test.ts`: fix the import, not the rule.
- `apps/web/src/headers.test.ts` and `e2e/headers.e2e.ts`: the enforced header, its exact hosts, and a blocked image that must log a console error and fail the fixture.
- `e2e/fixtures.ts`: console errors and axe violations fail every journey. `e2e/nearest-station.e2e.ts`: no coordinate in any `/api/*` request, one Essentials fetch, one route.
- `scripts/gates/google-containment.test.ts`: fails on `google.maps` or `window.google` outside the adapter (the types are ambient, so the import rule alone cannot see it); it is a text guard, so an alias is not caught.
- Vitest per-file 100% thresholds and `scripts/gates/agent-docs-size.test.ts` (this file stays within 6,144 bytes).

## Read more

- [Specification](../specifications/nearest-station-slice.md), [ADR-0009](../adr/0009-maps-provider-design.md), [ADR-0011](../adr/0011-security-headers.md), [ADR-0018](../adr/0018-where-core-runs.md).
- [UI](ui.md), [security](security.md), [testing](testing.md), [architecture](architecture.md).
