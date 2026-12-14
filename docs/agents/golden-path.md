# Golden path

Read when: starting a new feature, slice, adapter or screen. Copy the reference slice, nearest station from a searched place ([specification](../specifications/nearest-station-slice.md)), and explain any deviation in the PR.

## Rules

- Wiring ([ADR-0028](../adr/0028-screen-composition.md)): a screen is one `defineRoute({ path, title, params, load })` in `routes.tsx`, a lazy chunk in `AppShell`; the table itself is a lazy chunk, so only `AppRoutes` may import `routes.tsx`, and only as `import("./routes")` or types. Visited screens stay mounted under a hidden `Activity`: clean up in effects. Hand state over with `navigate`/`Link` and typed params (station ids, never a position or place). A screen has one `h1` (focused on arrival) and no `main`, shows map data via `useMapOverlay` (ADR-0030); storage goes through `storage.ts`.
- Flow: pure rule in `packages/core` (browser-safe, public entry only) → port and adapter in `apps/web/src/adapters/<provider>` → feature in `apps/web/src/features/<name>` → a `routes.tsx` entry. Files to copy:
  - `adapters/maps/context.ts` (the port types a feature sees, `useMaps`), `provider.tsx` (loads once), `place-search.ts` and `session.ts` (suggestions with our own session token), `routes.ts`, `libraries.ts`, `config.ts` (pinned version, key reader).
  - `features/nearest-station/NearestStation.tsx` (reads `useMaps()`), `copy.ts`, `format.ts`, `geolocate.ts`.
- Only `adapters/maps` imports Google libraries or touches `google.maps` and `window.google`. A feature reads status and routes through `useMaps()` under the app's one `MapsProvider`; tests use a fake provider, never Google. Convert every Google value to a plain `Coordinate` or number before it leaves the adapter.
- Core runs in the browser, so the position and the chosen place never reach `/api/*` or a log. Device position only after a button press, with the consent line next to it.
- Cover every state: idle, loading, success, empty, geolocation denied, Maps or Places failure, Routes failure. All copy is fixed in `copy.ts`; error rules are in [UI](ui.md). A failed part shows its own `role="alert"`; the rest of the result stays. Derive a stale answer away (key the result by its inputs) instead of clearing it.
- Be frugal, the free tier is the budget: request only `location` for a place (Essentials), one `fetchFields` per selection, one route per (origin, station) pair with an in-memory cache, no retry, no request per render or keystroke of ours, and load the API only on first request. A missing key shows the unavailable state and loads nothing.
- The Maps key `VITE_GOOGLE_MAPS_API_KEY` is the owner's, in the root `.env`; key rules are in [security](security.md).
- Tests sit next to the code ([testing](testing.md)). The journey is `e2e/<name>.e2e.ts`: `installMapsStub` serves a fake API at the real `https://maps.googleapis.com` URL, so the enforced CSP is exercised, and aborts every other Google host. Add `expectTabReachesEveryControl` and an axe scan (the fixture runs it).
- The CSP is enforced from `apps/web/public/_headers` with exact hosts. Change it only as [security](security.md) says.
- Lazy features: every slice is loaded with `lazyFeature(() => import("./features/<name>/<Name>"))` from `apps/web/src/lazy-feature.tsx` (literal `import()` only). It gives a fixed `<output>` pending status and a fixed failure region (focus moves to it) with a Reload button: a reload is the recovery. Add no copy of your own for these states, and test the feature itself without the helper. `bun run bundle:check` limits the first-visit JS and CSS, each lazy screen's static closure, the deferred shell, the map layer and a total lazy ceiling (numbers in `scripts/gates/bundle-budget.ts`), and labels each file; a static import of the feature from the entry puts it back in the first visit. Slice CSS is covered in [UI](ui.md). Never raise a limit to pass ([ADR-0029](../adr/0029-bundle-budget-model-v2.md)). A loaded feature's own render error reaches the root `ErrorBoundary`; only a failed import shows the reload region.
- A new dependency also needs a bundle-budget measurement (`bun run bundle:check`). A new screen needs no budget line of its own: each screen the route table loads meets one per-screen limit, and the new screen counts in `TOTAL_LAZY_CEILING`; an unclassified lazy chunk fails the gate ([ADR-0029](../adr/0029-bundle-budget-model-v2.md)). Over a limit, cut bytes first: a limit changes only through an ADR that names the performance reason ([ADR-0035](../adr/0035-bundle-limits-from-a-performance-target.md)).

## Enforced by

- Maps containment (`maps-library-only-in-maps-adapter` and `scripts/gates/google-containment.test.ts`): see [architecture](architecture.md). Fix the import, not the rule.
- `apps/web/src/headers.test.ts` and `e2e/headers.e2e.ts`: the enforced header, its exact hosts, and a blocked image that must log a console error and fail the fixture.
- `e2e/fixtures.ts`: console errors and axe violations fail every journey. `e2e/nearest-station.e2e.ts`: no coordinate in any `/api/*` request, one Essentials fetch, one route.
- Vitest per-file coverage thresholds ([testing](testing.md)).

## Read more

- [Specification](../specifications/nearest-station-slice.md), [ADR-0009](../adr/0009-maps-provider-design.md), [ADR-0011](../adr/0011-security-headers.md), [ADR-0018](../adr/0018-where-core-runs.md).
- [UI](ui.md), [security](security.md), [testing](testing.md), [architecture](architecture.md).
