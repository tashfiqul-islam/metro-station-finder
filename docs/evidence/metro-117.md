# METRO-117 evidence: ship only the CSS and icons each screen uses

Date: 2026-11-11. Base: `d594606` (`feature/metro-rebuild`, merge of PR 134); the pull request base is now `c20862f`, which is `d594606` plus the merged METRO-135 vitals e2e change only (the log of `d594606..c20862f` with `--stat`: three commits, all touching only `e2e/vitals.e2e.ts`, so no CSS, icon or bundle impact; the measurements below were not repeated for it). Head: the tip of `ticket/metro-117-css-icons-split` in the pull request. Windows 11, Bun 1.4.4, Node 26.13.0, Playwright 1.64.1. Scope: the ticket (Foundation fix 3); a bundle measurement is why an evidence file exists.

## What changed

- CSS: the handoff-shaped `common.css`, `nearby.css` and `route.css` are split by component. Each component file is imported by the module that draws it, so a screen downloads only the components it uses. The files were cut byte for byte from the originals; only a header line and the `@import` lines (`tokens-parts.css`, `fonts-mono.css`) were added, each only where the file uses them.
  - `common.css` became `typography`, `button`, `roundel`, `notice`, `empty`, `status`, `skeleton`, `toast`, `lazy`. `lazy.css` is imported by nothing: no element carries a `lazy` class (see the notes below).
  - `nearby.css` became `intro`, `live-line`, `locate`, `tiles`, `result`, `neighbour`, `also`.
  - `route.css` became `route` (the card), `scrubber`, `quick`, `ticket`, `ticket-trip`, `along`, `fare-map`.
  - Kept for future screens and imported by nothing today: `intro`, `live-line`, `tiles`, `neighbour`, `route`, `scrubber`, `quick`, `ticket-trip`, `along`, `fare-map`, `skeleton`, `lazy` (and the untouched `line`, `settings`, `palette`, `header-extras`). The CSS gate (`scripts/css-rules.ts`) still scans every file under `styles/`.
- Icons: one module per icon in `apps/web/src/icons/shapes/` (31 files, each block copied verbatim from the old `icon-data.ts`). The `IconShapes` type lives in `icons/Icon.tsx`; a separate type-only file would need an exemption in `scripts/coverage-scope.ts`, and a gate is not changed here. A shape module imports the type with `import type`, which the build erases.
- Deleted, with the drift tests that guarded them in the same change: `icons/icon-data.ts`, `features/station-picker/picker-icons.ts` (and `.test.ts`), `features/nearest-station/location-icons.ts` (and `.test.ts`). Also deleted: `features/line-map/control-icons.ts` (and `.test.ts`). The ticket names the first two files; `control-icons.ts` was the same pattern (METRO-111: three zoom icons copied into the lazy chunk, a drift test keeping them in sync), so leaving it would keep the workaround the ticket removes.
- `Icon.test.tsx` now globs `shapes/*.ts`: 31 modules, one export each, file name equal to the export in kebab case, each renders a hidden `currentColor` SVG.

## Bundle (Repo-verified, `bun run build` then `bun run bundle:check`, raw / gzip bytes)

| Bucket or chunk               | Base `d594606`   | Head `b49f914`   | Head final       | Limit (raw / gzip) |
| ----------------------------- | ---------------- | ---------------- | ---------------- | ------------------ |
| Entry `index-*.js`            | 235,447 / 74,077 | 235,447 / 74,076 | 235,447 / 74,077 |                    |
| First-visit JS (bucket)       | 236,040 / 74,424 | 236,040 / 74,423 | 236,040 / 74,424 | 250,000 / 80,000   |
| First-visit CSS (`index.css`) | 14,301 / 3,997   | 14,301 / 3,997   | 14,301 / 3,997   | 20,000 / 6,000     |
| Nearby CSS (lazy)             | 49,487 / 8,274   | 35,365 / 5,906   | 34,870 / 5,832   |                    |
| Nearby JS (lazy)              | 45,737 / 16,021  | 45,732 / 16,019  | 45,732 / 16,018  |                    |
| Lazy screen Nearby (bucket)   | 95,224 / 24,295  | 81,097 / 21,925  | 80,602 / 21,850  | 120,000 / 30,000   |
| Shared lazy (bucket)          | 20,389 / 9,157   | 20,389 / 9,157   | 20,389 / 9,157   | 27,000 / 12,000    |
| Worker `sw.js`                | 3,977 / 1,787    | 3,977 / 1,786    | 3,977 / 1,789    | 6,000 / 2,800      |

Entry bytes do not grow (the entry JS is byte-identical in size; the gzip figure differs by one byte). "Head final" drops the dead `lazy.css` import (review fix, below). The Nearby CSS is 14,617 raw / 2,442 gzip smaller than the base (29.5 percent raw; 14,122 raw before `lazy.css` was dropped). Gzip figures move by a byte or two between builds. No limit changed. The per-icon modules cost the entry nothing: the entry keeps only `monitor`, `moon` and `sun`, and a lazy chunk that imports a shape takes that module into itself.

Rule check on the minified Nearby CSS (a throwaway script, not committed): every head rule exists verbatim in the base chunk (0 new rules); 176 of the 406 base rules are gone, all for classes that no source file mentions (`intro`, `live-line`, `tiles`, `nb`, `skeleton`, `route`, `scrub`, `quick`, the ticket trip parts, `along`, `fare-map`). A search of the TSX for dynamically composed class names found only literal alternatives (`map__line--dim`, `map__pill--term`, `status` or `visually-hidden`, `empty` or `pick__feedback`), so no kept-looking class is built at run time.

## Cascade order

Splitting changes the order in which components appear in the Nearby chunk (base: `btn`, `notice`, `status`, `toast`, `lazy`, `locate`, `result`, `also`; head: `notice`, `eyebrow`, `result`, `also`, `btn`, `status`, `locate`, then `toast`). No pair of rules with equal specificity that can match one element and set one property changed relative order: classes that share a `className` string and a property are all in one file, except where the order is kept (`station-picker.css` still follows `ticket.css`). The visual compare below is the proof by measurement.

## Visual compare (no visual change)

Method (Repo-verified, an uncommitted throwaway Playwright spec; no pixel baselines are committed). Both trees (base `d594606`, head) were built with `VITE_GOOGLE_MAPS_API_KEY=fake-key-for-tests` and served from two local static servers; the Maps script is the `e2e/maps-stub.ts` fake, every other Google host is aborted, geolocation is the fake seam with synthetic coordinates near the first station. For each browser (Chromium, Firefox, WebKit, Playwright 1.64.1, local), each width (390 and 1280 px), each theme (light, dark) and each state, a fresh context loaded each build three times. After finite animations ended and looping ones were cancelled (so both builds sample one frame), the page was screenshotted until two shots in a row matched, then:

- Pixels, tolerance 0: a pixel counts as a difference only if no base sample equals any head sample at that pixel (so the nondeterminism of one build, which is real in this environment, is not reported as a change).
- Computed style: every element's full `getComputedStyle` (and `::before`, `::after` where they generate content) plus its bounding rect, compared in document order between the first base and the first head load.

States: home (picker closed), list open (typed `mir`), full list, no match (empty state), station result with ticket and fare for Motijheel and for the terminal Uttara North, location fix (good, rough, denied, unavailable, pending), a fix then a pick, Maps script failing then denied, hover on Use my location, keyboard focus after three Tab presses, hover on a map control, and an injected toast. The line map is on screen in all of them. Extra variants: reduced motion (light: home, result, good fix, denied, pending; dark: good fix, pending) and forced colors (light: home, list open, result, good fix, denied, pending, toast). That is 96 comparisons per browser, 288 in all.

Result: computed-style differences 0 in Chromium and Firefox. Differing pixels: Firefox 0, WebKit 0, Chromium 49 in three comparisons, each explained:

- `1280 light list-all` (21 px) and `1280 light result-terminal` (7 px): 1 to 4 levels of 255 on the antialiased rounded corners of the left panel (for example (12,76), (30..32,76), (12,760)), in both directions across pixels. The panel's CSS is in the entry stylesheet, which is the same file in both builds (`index-nPOHJw0y.css`, byte-identical), and the computed styles and rects match. Chromium also reports 2 to 143 pixels per state that differ between two loads of the same build, so this is raster noise.
- `1280 light-forced list-open` (21 px, `x=100, y=569..589`, base white, head black): the 1 px text caret after the typed `mir` was drawn in the head samples and not in the base samples (caret blink phase; `caret: "hide"` does not stop Chromium's caret in forced colors). The screenshot shows the caret in the head build; styles and rects are identical.

WebKit reported style differences in 17 comparisons, all of two kinds that also appear between two loads of the same base build: the document has one element more or fewer at the end (168 vs 167; a late live region, timing) and the SVG gradient id of the searching mark (`search_r_2_g` vs `search_r_3_g`, a React `useId` counter). No property or rect of any shared element differed. An earlier pass with two samples per build and stable-pixel masks gave Chromium 281 and 99 pixels in other places over two runs and 0 in Firefox and WebKit, which is how the noise level was measured; it is not a result.

Not covered: the Maps widget is the stub, not Google's; touch hover states; real devices (METRO-121, the owner's); the toast only as injected markup (see the notes below).

## Review fix: `lazy.css` dropped

The independent review found that nothing uses `.lazy`, `.lazy__text` or `.lazy__bars`, so `Nearby.tsx` no longer imports `lazy.css` (the file stays as unused CSS). Repo-verified: no TSX, e2e spec or script uses the classes; the Nearby CSS fell by 495 raw / 74 gzip bytes and the lazy screen bucket to 80,602 / 21,850 (table above); the entry is unchanged. The Chromium compare was repeated against the base (same method, 3 loads per build, both widths, light, dark, reduced-motion and forced-colors variants, 96 comparisons): differing pixels 0, computed-style differences 0, and 0 elements with a `lazy` class in any state of either build. This is the head after the fix; Firefox and WebKit were not repeated, since the change removes only rules for a class no element carries.

## Notes for the owner (pre-existing, not changed here)

- **The toast can be unstyled (known issue, not new, not a regression).** `sw/register.ts` builds `.toast`, `.toast__text`, `.toast__action` and `.toast__close` inside the shell's `toast-region` on every route, but `toast.css` reaches the page only inside the Nearby chunk (before this change through `common.css`, now through `toast.css` imported by `Nearby.tsx`). So the service-worker update prompt is unstyled until the Nearby chunk has loaded, and stays unstyled if that chunk fails to load. This change keeps the behaviour exactly (no visual change) and does not fix it; the fix is to load `toast.css` with the shell or with the registration module, which changes the entry or shared-lazy budget and needs its own measurement. Repo-verified by reading the import graph; the injected-toast compare states only that the styled toast renders the same once the chunk is loaded.
- **`lazy.css` was dead.** The old `common.css` carried `.lazy`, `.lazy__text` and `.lazy__bars`, and `Nearby.tsx` imported the split file, but no TSX, e2e spec or script uses those classes, `lazy-feature.tsx` renders its fallback without a class, and across all compared states in Chromium no element carried a `lazy` class (counted from the computed-style dumps). The import is dropped and the file is kept as unused CSS for a future loading placeholder. An earlier version of this file said it styled the Suspense fallback of the Nearby chunk; that was Inferred and wrong.
- **`--font-mono` coupling (pre-existing).** `fonts-mono.css` is imported by `typography`, `quick`, `scrubber`, `ticket-trip`, `fare-map`, `live-line` and `neighbour`. `base.css`, `map.css`, `line.css`, `header-extras.css`, `palette.css` and `station.css` also set `--font-mono` without importing it and rely on `typography.css` being in the same chunk. The header of `fonts-mono.css` says so.
  - Superseded 2026-12-14 (planning#236): TypeScript now imports `fonts-mono.css`, never a CSS `@import`; see the [ADR-0021 amendment](../adr/0021-design-foundation-styling.md) of that date.

## Commands

Run: `bun run check` (exit 0: format, oxlint, boundaries, dependency-cruiser, knip, links, branches, Bun tests 1,514 and Vitest 544 with 100 percent coverage, coverage scope, `tsc -b`), `bun run build`, `bun run bundle:check`, the visual compare above (and again on Chromium for the `lazy.css` change), `bun run smoke` on Chromium. Not run: real-phone checks (the owner's, METRO-121).
