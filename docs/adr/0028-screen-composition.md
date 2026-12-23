# ADR-0028: Compose screens on the History API with kept screens, typed URL params and one storage seam

- Status: Accepted
- Date: 2026-12-13
- Amended: 2026-12-23 (planning#356, route layout; planning#355, map route layout); 2026-12-24 (planning#368, route layout withdrawn)

## Context

The app has several screens (Nearby, Route and fare, Line, Settings, Station detail) behind a shell with tabs and a command palette. Screens hand state to each other, and a tab switch must not lose typed text or results. Positions, coordinates and place text must never reach a URL or storage ([ADR-0009](0009-maps-provider-design.md)). No router dependency is allowed, and the Navigation API is missing from the supported Safari 16.4 and Firefox 114 floors ([ADR-0031](0031-browser-support-matrix.md)).

## Decision

We compose screens without a library, on the History API.

- `apps/web/src/navigation.tsx` owns the URL: `usePathname`, `useSearch`, `navigate(to, { replace, focus })` and `Link`. `navigate` goes only to a path of the route table, refuses another origin, and refuses any query value or path segment that looks like a position (`privacy.ts`), all before the URL changes.
- A route is one `defineRoute({ path, title, params, load })` entry in `routes.tsx`. `params` maps each query name to a parser (`stationParam`, and `stationEndParam` for Route and fare, which turns an unknown id-shaped slug into `"unknown"` so the valid end stays). An unknown, repeated, refused or position-like query is dropped and the URL is replaced with the bare path.
- Station and fare pairs have their own URLs, `/station/<id>` and `/fare/<from>/<to>` ([ADR-0037](0037-prerender-home-screen-and-hydrate.md)). `navigation.tsx` reads them as `/station?station=<id>` and `/fare?from=<from>&to=<to>`, so the typed params and the privacy rule apply unchanged. Old query links are replaced in place.
- `AppRoutes` keeps every visited route under React `<Activity>`, visible only for the current one, so hidden screens keep their state. Map overlays and the Maps provider sit above the screens ([ADR-0030](0030-persistent-map-layer-and-app-maps-provider.md)).
- The document title is the route's `title`. After a navigation, never on first load, focus moves to the screen's `h1` and a polite `output.route-status` names the route.
- `storage.ts` is the only `localStorage` access: versioned keys `msf:v1:<name>` with a guard per entry. Only preferences and station ids may be stored.

## Consequences

- A new screen is one table entry with typed params, title, focus and kept state.
- Kept screens cost memory and low-priority re-renders; effects must clean up fully.
- A new stored format is a `v2` key with the old key as `legacyKey`.

Enforced by: `apps/web/src/AppRoutes.navigation.test.tsx`, `apps/web/src/routes.test.tsx`, `apps/web/src/navigation.test.tsx`, `apps/web/src/storage.test.ts`, `apps/web/src/privacy.test.ts`, `e2e/navigation.e2e.ts`, `e2e/fixtures.ts`.

## Amendments

- 2026-12-23, planning#356: a route may set `layout: "page"` in its `defineRoute` entry. `AppRoutes` passes the shown route's layout to `AppShell`, which marks `.app` with `data-layout="page"`; `shell.css` then hides the map and the sheet's handle and lets the panel fill the screen under the header, above the phone tab bar, so the screen reads as a full-width page. The map stays mounted (ADR-0030) and comes back when the rider leaves the route. Only Terms and privacy uses it; a screen that shows anything on the map must not. Enforced by `apps/web/src/routes.test.tsx` and `apps/web/src/shell/AppShell.test.tsx`.
- 2026-12-23, planning#355: a route may set `layout: "map"` in its `defineRoute` entry (`ShellLayout`); `AppRoutes` passes the shown route's layout to `AppShell`, and `AppShell` marks `.app` with `data-layout="map"`: the map owns the screen, the screen floats its own `.top-card` over it on a phone, and the sheet is drawn only while the screen reports content (`useSheet().setSheetShown`, `data-sheet="none"` otherwise). Only Nearby uses it ([ADR-0042](0042-directions-view-and-map-layout.md)). Enforced by `apps/web/src/features/nearby/Nearby.test.tsx` and `e2e/directions.e2e.ts`.
- 2026-12-24, planning#368: the `layout: "page"` reading layout is withdrawn. On owner feedback, Terms and privacy sits in the panel over our own map like every other screen, so no route used it; only the `"page"` value and its `shell.css` rules are removed. The `layout` field, `AppShell`'s `data-layout` and the `"map"` value (planning#355) stay. A text screen with no map overlay is an ordinary panel screen.
