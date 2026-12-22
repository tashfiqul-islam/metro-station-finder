# Golden path

Read when: starting a new feature, slice, adapter or screen. Copy the reference slice, `apps/web/src/features/nearest-station/`, and explain any deviation in the PR.

## Rules

- Flow: pure rule in `packages/core` (public entry only), then the adapter in `apps/web/src/adapters/<provider>`, then the feature in `apps/web/src/features/<name>`, then one `defineRoute({ path, title, params, load })` entry in `routes.tsx` ([ADR-0028](../adr/0028-screen-composition.md)). Only `AppRoutes` imports `routes.tsx`, as `import("./routes")` or types.
- Screens: visited screens stay mounted under a hidden `Activity`, so clean up in effects. Hand state over with `navigate` or `Link` and typed params (station ids, never a position or place). One `h1`, focused on arrival, and no `main`. Map data goes through `useMapOverlay`; storage through `storage.ts`.
- Only `adapters/maps` touches Google libraries, `google.maps` or `window.google`. Features read status and routes through `useMaps()`; tests use a fake provider. Convert every Google value to a plain `Coordinate` or number before it leaves the adapter.
- Privacy: the position and the chosen place never reach `/api/*` or a log (ADR-0009). Ask for the device position only after a button press, with the consent line beside it.
- Cover every state: idle, loading, success, empty, geolocation denied, Maps or Places failure, Routes failure. Copy is fixed in `copy.ts`. A failed part shows its own `role="alert"` and the rest stays. Key a result by its inputs instead of clearing a stale one.
- Stay inside the free tier: request only `location` for a place, one `fetchFields` per selection, one route per (origin, station) pair with an in-memory cache, no retry, no request per render or keystroke, and load the API on first use. A missing key shows the unavailable state and loads nothing.
- Load every slice with `lazyFeature(() => import("./features/<name>/<Name>"))` (literal `import()` only). It owns the pending and reload states; test the feature without it.
- `bun run bundle:check` limits the first-visit JS and the total JS (`scripts/gates/bundle-budget.ts`). A new dependency needs a measurement. Over a limit, cut bytes; a limit changes only through an ADR naming the performance reason ([ADR-0035](../adr/0035-bundle-limits-from-a-performance-target.md)).
- Tests sit next to the code. The journey is `e2e/<name>.e2e.ts`: `installMapsStub` serves a fake API at the real Google URL so the enforced CSP is exercised. Add `expectTabReachesEveryControl`; the fixture runs axe.
- The CSP lives in `apps/web/public/_headers`; change it only as [security](security.md) says.

## Enforced by

- Maps containment rules: see [architecture](architecture.md).
- `e2e/fixtures.ts`: console errors and axe violations fail every journey. `e2e/nearest-station.e2e.ts`: no coordinate in any `/api/*` request, one Essentials fetch, one route.

## Read more

- [Nearest-station specification](../specifications/nearest-station.md), [ADR-0009](../adr/0009-maps-provider-design.md), [ADR-0035](../adr/0035-bundle-limits-from-a-performance-target.md), [UI](ui.md), [testing](testing.md).
