# ADR-0034: Command palette: an inert-page modal, one global shortcut, a fixed list of actions

- Status: Accepted
- Date: 2026-12-14
- Ticket and specification: metro-station-finder/planning#195, no separate specification; the ticket and the design handoff revision 10 (`docs/design/handoff/interactions.md` "Command palette", `handoff.md`, `apps/web/src/styles/components/palette.css` and `header-extras.css`) are the contract. The ticket names this record ADR-0033; that number went to planning#214 first.

> Note 2026-12-15 (planning#240): the palette limit and the total lazy ceiling here, and the "no headroom beyond rounding" ruling, are superseded by [ADR-0035](0035-bundle-limits-from-a-performance-target.md): the palette limit is measured plus 15 percent, and limits change only through an ADR that names the performance reason.

## Context

- The ticket asks for a command palette: Ctrl+K (Cmd+K on Apple platforms) or a search button in the controls cluster opens a modal dialog; a rider types a station name or an action and runs it with the keyboard.
- Repo-verified: `palette.css` sets the scrim (`.palette`: fixed, full viewport, flex, its own padding and background) and the box (`.palette__box`). A native `<dialog>` opened with `showModal()` gets user-agent rules for `dialog` and `dialog:modal` (`max-width`, `max-height`, `margin: auto`, `border`, `padding`, `background`, `color`, `width` and `height: fit-content`); the scrim would need a reset for each of them, a CSS value change the ticket rules out as the condition for the native element.
- Repo-verified: the controls cluster `.ctl-cluster` has a `backdrop-filter`, which makes it the containing block of a fixed descendant, so a palette drawn inside the cluster could not cover the page.
- Repo-verified (`bun run build`, then `bun run bundle:check`, at 05edde5, the first base of the branch): the deferred shell was 36,159 / 15,575 of 36,200 / 15,600 (raw / gzip bytes), the first-visit JS 247,154 / 78,524 of 250,000 / 80,000 and the first-visit CSS 19,778 of 20,000. The trigger's stylesheet (`header-extras.css`, with the lazy `tokens-parts.css` it imports) cannot be in the first visit, and the deferred shell has no room for the trigger or the palette.
- ADR-0029: a deferred shell root (`^src/shell/[A-Za-z][\w-]*\.tsx?$`) counts in the deferred shell; a lazy chunk no root reaches fails the gate as unclassified.
- Decision 4 of the ticket: "Use my location" in the palette goes to Nearby and focuses its existing button; the palette asks for no position (ADR-0009).

## Decision

- We will draw the palette as a `role="dialog"` box with `aria-modal="true"` and the name "Search stations and actions", inside the `.palette` scrim, rendered as a child of `body` through a React portal. While it is open every other child of `body` (the app root among them) has the `inert` attribute, so Tab, the pointer and assistive technology reach only the dialog. Focus moves to the input on opening. Escape, a click on the scrim, the shortcut again or running a row closes it, and focus goes back to what opened it: the pressed trigger, or the element that had focus when the shortcut was pressed. We will not use `<dialog>`.
- We will register one `keydown` listener on `document` for Ctrl+K and Cmd+K with no other modifier, on every platform (`aria-keyshortcuts="Control+K Meta+K"`). It toggles the palette. While the palette is closed it leaves the key to a focused text field (a text-like `input`, a `textarea`, a `select` or a `contenteditable` element, read through shadow roots), which keeps its own shortcuts. The trigger shows "⌘K" when `navigator.platform` names an Apple platform and "Ctrl K" otherwise, because the bundled Latin fonts have no "⌘" (handoff, Visual changes rule 3).
- We will offer a fixed list of five actions in this order: Use my location, Route and fare, Line, Settings, and Switch to dark or light theme (the appearance not shown). Each action with a route is listed only while that path is in the route table (`isRoutePath` in `navigation.tsx`); stations are listed only while Station detail (`/station`) is. Typed text filters actions by a case-insensitive substring of their label and stations by `matchStations`. There is no fuzzy search and no new dependency.
- We will split the palette into three parts by what each costs:
  - First visit: `src/shell/palette/PaletteLauncher.tsx`, the shortcut handler and the open state, statically imported by `AppRoutes`, which passes it to the shell's `actions` slot.
  - After first paint: `src/shell/palette/PaletteTrigger.tsx`, the trigger buttons and `header-extras.css`, a lazy chunk like the offline chip; a trigger chunk that cannot load draws nothing and the shortcut still works.
  - On first opening: `src/shell/palette/CommandPalette.tsx`, the dialog, `palette.css` and the station list.
- The two lazy chunks are nested under `src/shell/palette/`, so they are not deferred shell roots. They form a `palette` bucket of their own in `scripts/gates/bundle-budget.ts`, by exact manifest key, counted like the map layer (ADR-0029 amendment 2026-12-13): the full static closure of each root, shared chunks included, once in the total lazy ceiling. Their closures must not reach a `src/features/` key; the gate fails with the deferred shell's fixed message if they do. The pure station helpers the palette needs (`match.ts`, `stop.ts`) moved from `src/features/station-picker/` to `src/stations/` for that reason.
- The trigger's "Ctrl K" label draws in the page's font (`palette-trigger.css`), not the mono font `.kbd` sets: the trigger shows on a desktop first visit, which downloads Hanken Grotesk only (METRO-105, `e2e/design-foundation.e2e.ts`); a mono label there fetched JetBrains Mono on every desktop first visit. The palette itself keeps the mono font for its group labels, hints and keys.
- A navigation can name its own focus target: `navigate(path, { focus: selector })` makes the arriving screen focus that element instead of its `h1`; every navigation and every Back or Forward clears it. "Use my location" uses it for the `.locate` button.

- Review fixes (planning#195 review): Escape closes the palette wherever focus is while it is open, through a capture `keydown` listener the dialog registers on `document`. A press inside the box off the input keeps focus in the input (`mousedown` is prevented) or brings it back (`pointerdown`). Focus goes back to the opener in a passive effect cleanup, after React's commit, because React refocuses the element that had focus before the commit (the page body, after a Tab out) and would undo a return made during it. Only a press that starts and ends on the scrim closes the palette. A repeated key event does not toggle it. `apps/web/src/shell/**` may not import `apps/web/src/features/**` (dependency-cruiser rule `shell-never-imports-features`, test files exempt).
- The trigger chunk failing is an accepted, documented exception: it draws nothing, because Ctrl+K and Cmd+K still open the palette and the trigger is only an entry point (CTO ruling on planning#195).
- The actions show their route's tab icon, which `AppRoutes` passes in from the route table (`tabs`) rather than the palette importing the icon modules. Imported, those modules became a chunk the route table shared with the palette, and the first-visit preload carried it (+108 raw / +74 gzip).

Measured with `bun run build`, then `bun run bundle:check` (before at 58bb540, the merged base with planning#191; after at the PR head):

| Bucket              | Before           | After            | Limit                                                                                      |
| ------------------- | ---------------- | ---------------- | ------------------------------------------------------------------------------------------ |
| First-visit JS      | 247,154 / 78,526 | 249,239 / 79,387 | 250,000 / 80,000 (unchanged)                                                               |
| First-visit CSS     | 19,738 / 5,058   | 19,835 / 5,084   | 20,000 / 6,000 (unchanged)                                                                 |
| First-visit preload | 5,695 / 2,688    | 5,948 / 2,808    | 6,200 / 3,000 (unchanged)                                                                  |
| Deferred shell      | 36,159 / 15,585  | 36,159 / 15,581  | 36,200 / 15,600 (unchanged)                                                                |
| Palette             | none             | 24,272 / 9,825   | 24,300 / 9,900 (new: the next hundred above the measured value)                            |
| Total lazy          | 212,305 / 76,181 | 232,497 / 83,525 | 232,500 / 83,600 (was 213,600 / 76,600; the measured value rounded up to the next hundred) |

Where the first visit grows, measured by building without each part (`vite build`, then `bun run bundle:check`):

- First-visit CSS, +97 raw / +26 gzip: `palette-launcher.css`, two rules that repeat `header-extras.css`'s hiding rules. WebKit can draw the trigger chunk's buttons before it applies their stylesheet while another stylesheet is still loading (5 of 720 WebKit runs showed both triggers, unstyled); with these rules the narrow page shows only the icon button, styled by `shell.css`, and the wide page shows neither until the stylesheet applies.
- First-visit JS, +2,085 raw / +861 gzip:
  - `src/shell/palette/PaletteLauncher.tsx`, +2,033 / +825: the shortcut handler and the text-field test, the open state, the portal, the two lazy loaders, the React Compiler's memo cache for the component (ADR-0032 forbids opting out), and Vite's preload lists for the two chunks (16 entries in `__vite__mapDeps`).
  - `src/navigation.tsx`, +52 / +31: `isRoutePath` and the `focus` option of `navigate` with its `arrivalFocus` reader, cleared on every navigation and on Back or Forward.
- First-visit preload, +253 raw / +120 gzip:
  - `src/route-screens.tsx`, +56 / +20: `Arrival` focuses a navigation's target instead of the `h1`.
  - The route table chunk, +197 / +96: its preload lists for the screens name more files, because the chunks the palette shares with the screens (the station matcher, the stop text, `reveal-option`, the search icon, `empty-rest.css`) are now chunks of their own.
- Cut: the shared icon chunk above (−108 / −74 of preload). Not cut: everything else in the launcher is the shortcut working from the first render, which the ticket asks for. The focus API is how "Use my location" lands on the button without a race. The preload lists come from sharing code instead of copying it into the palette. First-visit JS is at 99.7 percent raw / 99.2 percent gzip, and first-visit CSS at 99.2 / 84.7 percent, of the unchanged limits.

## Consequences

- The first visit pays only for the shortcut handler and the open state: 2,085 raw / 861 gzip bytes of first-visit JS, which leaves 761 / 613 under the unchanged limit. The trigger appears a moment after first paint, beside the theme button; the shortcut works from the first render.
- On the first opening, keys typed before the palette chunk has arrived are not in its input (Inferred; the chunk is about 8 KB). Later openings are immediate.
- The new shared chunks moved `search.css` into a stylesheet that loads after Nearby's own, which turned off the search field's focus ring (`e2e/nearest-station.e2e.ts` A6 caught it). Its rule in `place-search.css` now has one more class, so it wins whatever order the chunks' stylesheets load in.
- The palette chunk and its stylesheet are fetched on the first opening. Opened offline before that, the chunk cannot load: the secondary failure status of `lazy-feature.tsx` announces it, with its Reload button, and the page stays usable. That status is drawn at the end of `body`, outside the dialog, and may be off screen (Inferred); the palette is a shortcut to things the page offers anyway.
- Pressing "Use my location" in the palette while Nearby is already shown adds a history entry, as a press on its tab does.
- Cost if wrong: a rider whose browser or assistive technology mishandles `inert` could reach the page behind the dialog. `inert` is in every engine of the support matrix (ADR-0031); the e2e journey checks Tab on all four Playwright projects.

## Alternatives considered

- A native `<dialog>` with `showModal()`: rejected under the ticket's own condition; `palette.css` would need a reset for each user-agent rule above.
- The palette as a top-level module of `src/shell/` (the ticket's path), counted in the deferred shell: rejected; the deferred shell had 41 raw and 25 gzip bytes left, and its limit is not raised for a new part.
- The trigger in the first visit: rejected; its stylesheet imports the lazy tokens and the first-visit CSS had 222 raw bytes left.
- A fuzzy-search dependency: rejected by the ticket; substring matching over five labels and sixteen stations is enough.

## Confirmation

- `apps/web/src/shell/palette/CommandPalette.test.tsx` (Vitest): the shortcut, Escape, the scrim and the trigger open and close the dialog with focus back and the page behind inert; the text field rule; the list, its groups and its one active option; the filters and the empty state; the arrows and the pointer; each action, the station's sheet rule and the theme label; "⌘K" and "Ctrl K" from an injected platform string.
- The same file, review cases: Escape from the page body after focus left the input, focus kept or brought back by a press in the box, the scrim closing only on a press that starts and ends on it, a repeated key ignored, the tab icons shown. `CommandPalette.failure.test.tsx`: a palette chunk that cannot load shows the fixed lazy failure text and never the error's message. `PaletteTrigger.failure.test.tsx`: a trigger chunk that cannot load draws nothing and Ctrl+K still opens the palette.
- `scripts/policy/layering.test.ts`: a shell module importing a feature module in every import form fails `shell-never-imports-features`; a shell test file may.
- `apps/web/src/shell/palette/palette-model.test.ts`: the actions offered by the route table, the filters and the theme target.
- `apps/web/src/AppRoutes.nav.test.tsx`: a navigation's focus target, the `h1` fallback, and Back clearing it.
- `e2e/palette.e2e.ts` on all four Playwright projects: AC1, AC5, AC6 (no geolocation request, no Google request), the review's Tab-out-then-Escape and footer-click-then-Escape journeys (red on the code before the review), AC10 (axe in both themes at 390 and 1280 px, from the trigger and from the shortcut; reduced motion; reduced transparency on Chromium; forced colours outside WebKit).
- `scripts/gates/bundle-budget.test.ts` ("palette bucket (planning#195)"): the bucket's closure, its limit at and one byte over, lookalike keys failing closed, the `src/features/` rule, the pinned limit; `bun run bundle:check` on the real build.

## Amendment 2026-12-17 (planning#307): the launcher is a lazy chunk

Context, Repo-verified at 7f04d15: since ADR-0037 the shell mounts the launcher only once the page is hydrated (`hydrated && actions` in `AppShell`), so Ctrl+K has not worked "from the first render" since then. Before hydration a press does nothing. The launcher was still 1,488 raw bytes of the entry (the measured fall below), and first-visit JS had 588 raw bytes left.

Decision, CTO ruling on planning#307, replacing "First visit: `src/shell/palette/PaletteLauncher.tsx` ... statically imported by `AppRoutes`":

- `AppRoutes` loads the launcher with `lazyFeature`, silent while it loads. A launcher that cannot load draws nothing, like the offline chip: never a failure region in the header. The palette is then unreachable until a reload: no trigger and no shortcut. The section nav still reaches every screen. The trigger and the dialog stay lazy chunks of their own, loaded by the launcher.
- `PaletteLauncher.tsx` is a palette root (`PALETTE_ROOTS` in `scripts/gates/bundle-budget.ts`). The line only classifies its chunk, which would otherwise fail closed as unclassified; no limit changes.
- The two trigger-hiding rules (`palette-launcher.css`) stay in the entry, now imported by `AppRoutes`, so first-visit CSS is unchanged.

Consequences: Ctrl+K works once the launcher's chunk has run, a moment after hydration, rather than at hydration. A press before then does nothing and breaks nothing, as a press before hydration already did. The trigger appears one chunk later than before, because the launcher starts its import. First-visit JS falls from 249,412 / 79,477 to 247,924 / 78,858 raw / gzip bytes; the Palette bucket grows from 22,470 / 9,433 to 24,527 / 10,568, under its unchanged 28,000 / 11,300 limit.

Confirmation: `apps/web/src/AppRoutes.launcher.test.tsx` (a launcher chunk that cannot load draws nothing and the shell still works); `e2e/palette.e2e.ts` "planning#307" (Ctrl+K with the launcher chunk parked does nothing, then opens the palette once the chunk is in); `scripts/gates/bundle-budget.test.ts` (the launcher counts in the palette bucket).
