# ADR-0028: Compose screens on the History API with kept screens, typed URL params and one storage seam

- Status: Accepted (the owner accepted by merging on 2026-12-13, PR #169)
- Date: 2026-12-13
- Ticket and specification: METRO-169 (`metro-station-finder/planning#169`); the ticket and the CTO decisions recorded in it are the contract.

> Amendment 2026-12-13 (planning#177, [ADR-0030](0030-persistent-map-layer-and-app-maps-provider.md)). Supersedes "and gives each its own stable `setMap`", "(and so its map in the shell slot)" and "`setMap` semantics are otherwise unchanged" (Decision), and the Consequences line that Nearby's Maps provider and Places session live inside the screen. Each visited route now gets its own stable overlay setter through `MapOverlayContext`; only the shown route's overlay is drawn on the shell's one map, which stays mounted. One Maps provider sits above every screen. The rest of this record stands.

> Amendment 2026-12-16 (planning#303, parity R6). Route and fare's `from` and `to` use `stationEndParam`: an id-shaped slug the line lacks becomes `"unknown"` instead of refusing the query, so the valid end stays and the screen shows a notice for the unknown one; it writes back only the valid id. Any text that is not id-shaped, and any position-like value, is still refused as below.

> Amendment 2026-12-17 (planning#305, [ADR-0037](0037-prerender-home-screen-and-hydrate.md) amendment). A station has its own URL, `/station/<id>`, prerendered at build time; every in-app link uses it. `navigation.tsx` reads it as `/station?station=<id>`, so the typed params and the privacy rule below apply unchanged, and `navigate` also refuses a path segment that looks like a position. The old query link becomes the station's URL in place.

> Amendment 2026-12-17 (planning#306, [ADR-0037](0037-prerender-home-screen-and-hydrate.md) amendment). A fare between two different stations has its own URL, `/fare/<from>/<to>`, prerendered at build time; Route and fare writes it and Station detail links it. `navigation.tsx` reads it as `/fare?from=<from>&to=<to>`, so the typed params, `stationEndParam` and the privacy rule below apply unchanged, and `navigate` refuses a path segment that looks like a position. One end alone, or the same station twice, keeps the query form. The old query link becomes the pair's URL in place.

## Context

- Repo-verified (base `73b762b`): `navigation.ts` read only `location.pathname`; `routes.tsx` was an exact-match table of `{ path, load }`; `AppRoutes.tsx` remounted the screen with `key={path}`, so a route change threw away typed text and results; `index.html` had one static title and no navigation moved focus. Theme was the one stored value, as the raw string `localStorage["msf-theme"]`.
- Next come Route and fare, Line, Settings, Station detail, a command palette and a four-tab shell (planning#160). Screens must hand state to each other (a station chosen on one is the origin on another) and a tab switch must not lose work.
- CTO decisions (ticket): visited screens stay alive with React `<Activity mode="hidden">`; station ids may be in the URL; positions, coordinates and place text never (ADR-0009); one typed, versioned `localStorage` seam with a privacy rule, theme migrated onto it; no router dependency.
- Context7-verified (react.dev `<Activity>`, React 19.3.1 installed): a hidden boundary keeps state and DOM, hides its children with `display: none`, destroys their effects (so subscriptions, including `useSyncExternalStore`'s, end) and re-creates them when shown; hidden children still re-render at low priority. A hidden first render pre-renders without effects.
- Web-verified (MDN, Navigation API): Baseline "newly available" since January 2026. Context7-verified (Vite 8.3 `build.target` default `baseline-widely-available`): Chrome and Edge 111, Firefox 114, Safari 16.4; the handoff names the same 2023 baseline. The History API covers every one of them.
- Web-verified (W3C, Understanding SC 2.4.2): a single-page app should change the title to reflect the current view. SC 2.4.3 and 4.1.3 cover focus order and status messages.

## Decision

We will compose screens without a library, on the History API.

- `navigation.tsx` owns the URL: `usePathname`, `useSearch`, `useNavigations` (the count of navigations of this page), `navigate(to, { replace })` and `Link`. `navigate` goes only to a path of the route table (registered by `AppRoutes`), takes a fragment only as a lowercase slug, and refuses another origin and any query value that looks like a position (`privacy.ts`: decimal digits of any script split by separators), all before the URL changes. `Link` navigates in the page on a plain primary click and leaves modified clicks to the browser. The header Home link is a `Link`.
- A route is one `defineRoute({ path, title, params, load })` entry in `routes.tsx`. `params` maps each query name to a parser (`stationParam` for station ids, from core's `isStationId`; `@metro/core` is marked `"sideEffects": false` so the entry takes that check without the dataset chunk); the screen receives `params` typed from it. A query with an unknown or repeated name, a refused value or a position-like value is refused: the screen gets no params and `AppRoutes` replaces the URL with the bare path, adding no history entry.
- `AppRoutes` renders every visited route under `<Activity>`, visible only for the current one, and gives each its own stable `setMap`. A hidden screen keeps its state and the query it was last shown with; its effects (and so its map in the shell slot) end until it is shown again. `setMap` semantics are otherwise unchanged.
- The document title is the route's `title`. After a navigation, never on the first load, focus moves to the shown screen's `h1` (made focusable by script only, `tabIndex = -1`) and a polite `output.route-status` names the route. A routed screen without an `h1` throws on arrival.
- `storage.ts` is the only `localStorage` access: `stored(name, guard, legacyKey?)` entries under `msf:v1:<name>`, `readStored` (moves a legacy value to the versioned key on first read) and `writeStored` (throws on a refused or position-like value). Only preferences and station ids may be stored. Theme lives at `msf:v1:theme`, migrated from `msf-theme`; `theme-boot.js` reads the new key, then the legacy one.

## Consequences

- Adding a screen is one table entry; the screen gets typed params, a title, focus on arrival and kept state for free. Screens hand state over through station ids in the URL.
- Kept screens cost memory and low-priority re-renders while hidden. A screen's effects must clean up fully (React's own rule); work that should stop on hide belongs in an effect cleanup, not in unmount-only code.
- Nearby's Maps provider and Places session live inside the screen, so hiding Nearby ends their effects and showing it re-runs them. Moving the Maps provider and the map layer above the screens is planning#177's.
- The announcement repeats nothing when two navigations in a row land on routes with the same title: the status text does not change. The focused `h1` is still read.
- New stored values need an entry with a closed guard; a new format is `v2` with the old key as `legacyKey`.

## Alternatives considered

- A router library (React Router, TanStack Router): rejected by the CTO (no new dependency), and the entry budget has about 7.5 kB raw of headroom.
- The Navigation API: not available on the supported Safari 16.4 and Firefox 114 floors; a polyfill would be a dependency.
- Remount with `key={path}` and lift state into a store: every screen would need its own persistence, and DOM state (field text, scroll) would still be lost.
- JSON values with a version field in storage: the pre-paint boot script would have to parse JSON; a version in the key keeps it to one `getItem`.

## Confirmation

- `apps/web/src/AppRoutes.nav.test.tsx` and `apps/web/src/routes.test.tsx` (typed and refused params, title, focus, announcement, kept state), `apps/web/src/AppRoutes.kept.test.tsx` (text in the real Nearby screen survives a route switch), `apps/web/src/navigation.test.tsx`, `apps/web/src/storage.test.ts`, `apps/web/src/privacy.test.ts`.
- `e2e/navigation.e2e.ts` (title, `h1` focus and announcement on all four Playwright projects) and `e2e/fixtures.ts` (no page URL in any journey looks like a position).
