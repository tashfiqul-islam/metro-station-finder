# Golden path

Read when: starting a new feature, slice, adapter or screen. Copy the reference slice, `apps/web/src/features/nearest-station/`, and explain any deviation in the PR.

## Rules

- Order: the pure rule in `packages/core`, then the adapter in `apps/web/src/adapters/<provider>`, then the feature in `apps/web/src/features/<name>`, then one `defineRoute({ path, title, params, load })` entry in `routes.tsx` ([ADR-0028](../adr/0028-screen-composition.md)). Only `AppRoutes` imports `routes.tsx`.
- Screens: a visited screen stays mounted but hidden, so clean up in effects. Move state between screens with `navigate` or `Link` and typed params: station ids, never a position or place. One `h1`, focused on arrival, and no `main`. Map data goes through `useMapOverlay`; storage goes through `storage.ts`.
- Only `adapters/maps` touches Google. Features read status and routes through `useMaps()`, and tests use a fake provider. Turn every Google value into a plain `Coordinate` or number before it leaves the adapter.
- Privacy: the position and the chosen place never reach `/api/*` or a log. Ask for the device position only after a button press, with the consent line beside it.
- Cover every state: idle, loading, success, empty, position denied, Maps or Places failure, Routes failure. Copy is fixed in `copy.ts`. A failed part shows its own `role="alert"` and the rest stays. Key a result by its inputs, so a late answer never replaces a newer one.
- Stay inside the free tier: ask only for `location` for a place, fetch once per selection, ask for one route per pair of ends, cache in memory, never retry, never request per render or keystroke. Without a key, show the unavailable state and load nothing.
- Load a slice with `lazyFeature(() => import("./features/<name>/<Name>"))`, always with a literal `import()`. It owns the pending and reload states; test the feature without it.
- A new dependency needs the owner's yes and a `bun run bundle:check` measurement. Over a limit, cut bytes ([ADR-0035](../adr/0035-bundle-limits-from-a-performance-target.md)).
- Tests sit next to the code. The journey is `e2e/<name>.e2e.ts`: `installMapsStub` answers at Google's real address, so the real CSP is exercised. Add `expectTabReachesEveryControl`; the fixture runs axe.
- The CSP lives in `apps/web/public/_headers`; change it only as [security](security.md) says.

## Enforced by

- The import rules in [architecture](architecture.md).
- `e2e/fixtures.ts`: a console error or an axe violation fails any journey. `e2e/nearest-station.e2e.ts`: no coordinate in an `/api/*` request, one place fetch, one route.

## Read more

- [ADR-0009](../adr/0009-maps-provider-design.md), [nearest station](../specifications/nearest-station.md), [UI](ui.md), [testing](testing.md).
