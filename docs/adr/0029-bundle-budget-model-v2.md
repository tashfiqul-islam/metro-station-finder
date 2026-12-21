# ADR-0029: Bundle budget model v2: per-screen full closure, total lazy ceiling, deferred shell bucket

- Status: Superseded by the [ADR-0035 amendment of planning#321](0035-bundle-limits-from-a-performance-target.md#amendment-2026-12-22-planning321-two-budgets) (two budgets: first-visit JS and total JS)
- Date: 2026-12-13
- Ticket and specification: metro-station-finder/planning#170; no separate specification, the CTO decision of 2026-12-13 recorded in the ticket is the contract. Supersedes the per-screen ownership rule and the shared lazy allowance of [ADR-0023](0023-bundle-budget-model.md), and the worker amendment's "registration chunk is a shared lazy root" wording; the first-visit JS and CSS limits, the manifest rules, fail-closed classification, the head-script and worker buckets of ADR-0023 stand.

## Current decision (2026-12-14)

> Limits superseded 2026-12-15 by [ADR-0035](0035-bundle-limits-from-a-performance-target.md) (planning#240): every number in the table below, and every rule here or in the notes that raises a limit to a measured value rounded up to the next hundred or raises the total lazy ceiling by a screen's measured need. First-visit limits are not raised while the measured LCP misses 2,500 ms, the other limits are measured plus 15 percent, and every limit changes only through an ADR that names the performance reason. The bucket model and the other rules stand.

> First-visit preload amended 2026-12-15 by [ADR-0036](0036-slow-4g-lcp-home-screen-preload.md) (planning#244): the HTML also preloads the home screen's scripts and stylesheets. They count in a new first-visit bucket, "Home screen preload" (91,800 / 30,800), and still in their screen bucket. A preload outside the route table and the home screen fails closed.

Recorded by planning#227. This is the one current statement of the bundle budget and of lazy loading. It restates the dated amendments below, the still-current parts of [ADR-0020](0020-first-visit-budget-and-lazy-features.md) and [ADR-0023](0023-bundle-budget-model.md), which it supersedes, and their amendments (the ADR-0020 notes of 2026-12-14 included). It changes no decision; the accepted text and every amendment are left as written, and where they differ the later dated note wins. Measurements stay in the notes they came from.

`scripts/gates/bundle-budget.ts` (`bun run bundle:check`) reads the Vite manifest (`.vite/manifest.json`, kept out of the upload by `.assetsignore`) and limits every bucket in raw and gzip bytes, gzip per file:

| Bucket              | Counts                                                                                                                                                                                                            | Raw     | Gzip   |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ------ |
| First-visit JS      | the `index.html` entry, its static `imports` closure and the head script `theme-boot.js`; `dynamicImports` are never followed                                                                                     | 250,000 | 80,000 |
| First-visit CSS     | the CSS of those files                                                                                                                                                                                            | 20,000  | 6,000  |
| First-visit preload | every file `index.html` links as `modulepreload` beyond the first-visit set: the route table chunk and its static imports (planning#207)                                                                          | 6,200   | 3,000  |
| Each screen         | a chunk `src/routes.tsx` lists in its `dynamicImports`: its full static closure with CSS, plus the route table's closure; one limit for every screen (planning#207)                                               | 108,900 | 36,700 |
| Deferred shell      | the union of the closures of `src/theme/reveal.ts`, `src/adapters/maps/index.ts` (the Maps adapter), `src/sw/register.ts`, the web-vitals chunk, `src/vitals-report.ts` and the top-level modules of `src/shell/` | 35,800  | 15,400 |
| Map layer           | the closure of `src/shell/map/MapLayer.tsx` (planning#177)                                                                                                                                                        | 28,500  | 11,000 |
| Palette             | the union of the closures of `src/shell/palette/PaletteTrigger.tsx` and `src/shell/palette/CommandPalette.tsx` (planning#195)                                                                                     | 24,300  | 9,900  |
| Total lazy ceiling  | every lazy JS and CSS file once                                                                                                                                                                                   | 232,600 | 83,600 |
| Worker              | `sw.js`, outside the manifest and outside the total ceiling                                                                                                                                                       | 6,000   | 2,800  |

- A chunk that several roots reach counts in each of their buckets and once in the total ceiling. A deferred shell, map layer or palette closure that reaches a `src/features/` key fails with one fixed message.
- Fail closed: a missing or unparsable manifest, no `index.html` entry, a missing import or file, an emitted `.js` or `.css` file the manifest does not list, a preloaded file the build lacks, a registered `/sw.js` the build lacks, and a lazy chunk that no screen, route table or deferred shell root reaches (lookalike keys included) each fail with a fixed message. A CSS-only key whose stylesheet a bucket already counts is classified. Failure messages name the bucket.
- A new screen adds one `defineRoute` entry and no limit line; it raises only `TOTAL_LAZY_CEILING`, by its measured need, with the owner's approval. Line (planning#192, CTO ruling under the owner's delegation): total lazy 188,231 / 67,481 at 8133efd, 195,617 / 71,072 with the screen and the shell's arrival-focus fix for overlapping route loads, with its bounded stylesheet wait, from its review (`bun run build`, then `bun run bundle:check`); the raw fits 196,500, which stays, and the gzip ceiling is the measured value rounded up to the next hundred, from 67,500 to 71,100. The screen's own closure is 24,147 / 9,287, inside the per-screen 108,900 / 36,700. Scrubber and fare map (planning#191, CTO ruling): total lazy 195,617 / 71,072 at fa3b4c4, 213,569 / 76,563 with them and their review fixes (`bun run build`, then `bun run bundle:check`, at 364a511); both are over, so the ceiling is the measured value rounded up to the next hundred, from 196,500 / 71,100 to 213,600 / 76,600; the Fare screen's closure grows from 50,106 / 18,795 to 68,058 / 24,298, inside the per-screen 108,900 / 36,700, and no other limit moves. A new top-level module under `src/shell/` needs no gate edit while the deferred shell and the ceiling have room. No limit is raised to make a build pass.
- The route table is a lazy chunk: only `AppRoutes` imports `routes.tsx`, with `import("./routes")`. `scripts/build/route-table-preload.ts` adds it and its static imports to the built HTML as `modulepreload`, and `main.tsx` starts the import at module evaluation. `bun run route-cost` fails when a fixture route adds 100 raw bytes or more to the first-visit files, or 200 or more to those files plus the first-visit preload.
- Lazy features: a feature is loaded with a literal `import()` through `lazyFeature` (`apps/web/src/lazy-feature.tsx`): `React.lazy` in `Suspense`, a fixed pending `<output>`, and a fixed failure region with a "Reload the page" button whose text and focus follow ADR-0020; a feature loaded with no pending status is secondary and takes no focus (ADR-0030). A loaded feature's own render error goes to the root error boundary (ADR-0021). `web-vitals` is imported once the page has loaded and is idle, and the vitals sender `src/vitals-report.ts` is a deferred shell root (planning#185).
- The e2e stylesheet checks are rules, not counts (`e2e/stylesheets.ts`, planning#207).
- Not covered: font files and third-party scripts.

## Context

- Repo-verified (ADR-0023, `scripts/gates/bundle-budget.ts` at 287f3a8): a screen owned only the chunks no other root reached; a chunk two roots imported moved to one shared allowance of 27,000 raw / 12,000 gzip. Route, Line and Station are expected to share code with Nearby; a 30 KB chunk two screens import would fail "Shared lazy allowance exceeded" although neither screen grew, and every new piece of shared code renegotiated the shared number.
- Repo-verified (planning#160 comment): the rev-10 section nav (`src/shell/SectionNav.tsx` with `nav.css`) imported statically adds about 8 KB raw to the entry CSS (22,993 raw on that trial against the 20,000 limit). The first-visit CSS today is 19,401 raw, so the nav cannot be on the first visit without raising a first-visit limit, which the CTO decision excludes. Loaded lazily, a manifest chunk `src/shell/SectionNav.tsx` is unclassified and the gate fails closed (trial build, this ticket).
- Context7-verified (Vite docs for 8.3.5; Vite 8.3.8 and Rolldown 1.2.19 are installed, `bun.lock`): in `.vite/manifest.json` each JS chunk lists its static `imports` and `dynamicImports` as manifest keys and its own `css`; non-entry common chunks have `_`-prefixed keys; with `build.cssCodeSplit` (default `true`) the CSS of an async chunk is a separate file loaded with it; Vite preloads a dynamic entry's direct imports in parallel at any depth. So the files a lazy root needs when it loads are its own file, its CSS and the transitive closure of `imports` with their CSS: the closure this gate computes. Other dynamic imports a route loader makes beside the screen (for Nearby, the Maps adapter) are not in that closure.
- CTO decision (2026-12-13): each screen's limit counts its full static closure, shared chunks included; one total lazy ceiling; a deferred shell bucket for shell parts loaded after first paint (the nav, the controls cluster, the map layer); first-visit limits unchanged; numbers from measurement on the current head plus stated headroom.

## Decision

We will replace the per-screen ownership rule and the shared lazy allowance of ADR-0023 with three lazy buckets, each limited in raw and gzip bytes and checked by `scripts/gates/bundle-budget.ts` (`bun run bundle:check`). First-visit files never count in a lazy bucket, as before.

| Bucket                      | Counts                                                                           | Raw     | Gzip   |
| --------------------------- | -------------------------------------------------------------------------------- | ------- | ------ |
| First-visit JS (unchanged)  | every first-visit `.js` file, `theme-boot.js` included                           | 250,000 | 80,000 |
| First-visit CSS (unchanged) | every first-visit `.css` file                                                    | 20,000  | 6,000  |
| Each lazy screen (Nearby)   | the screen's chunk, its CSS and its full static `imports` closure with their CSS | 120,000 | 30,000 |
| Deferred shell              | the union of the full static closures of the deferred shell roots                | 32,000  | 14,000 |
| Total lazy ceiling          | every lazy JS and CSS file once, however many buckets count it                   | 147,000 | 45,000 |

- A chunk two roots import counts in each root's bucket. Sharing code no longer moves bytes between buckets, so it never fails a bucket that did not grow; the total ceiling counts the chunk once.
- Deferred shell roots, by manifest key: `src/theme/reveal.ts`, `src/adapters/maps/index.ts` (the map layer), `src/sw/register.ts`, the web-vitals chunk (pattern unchanged from ADR-0023) and any top-level module of `src/shell/` (`^src/shell/[A-Za-z][\w-]*\.tsx?$`: the section nav, the controls cluster and other rev-10 shell parts). They replace ADR-0023's shared roots: each is a shell-level part loaded after first paint, not a screen. A nested path, a test, a source map or a lookalike prefix does not match and fails closed.
- A screen's bucket excludes the deferred shell parts it loads. Today the Nearby route loader imports the Maps adapter beside the screen; the adapter counts in the deferred shell as the map layer, not in Nearby. So a screen's number is its static closure, not everything its route fetches. planning#177 moves the Maps provider to app level, where the adapter belongs to the shell outright.
- A deferred shell root must not carry a screen: if a deferred shell root's static closure reaches any `src/features/` manifest key, the gate fails with one fixed message naming the keys (`A deferred shell root statically imports a screen module under src/features/ (ADR-0029): ...`) and no listing. It does not see a feature module bundled into a shell chunk without its own key; review covers that.
- The rev-10 section nav lives in the deferred shell: it is imported lazily, its chunk key is `src/shell/SectionNav.tsx` and its CSS counts in the deferred shell and the total ceiling, never in the first-visit CSS.
- The worker (`sw.js`) keeps its own bucket and is not in the total lazy ceiling; it is not app code a page loads.
- Fail closed is unchanged: a non-first-visit chunk with JS or CSS that no screen and no deferred shell root reaches fails with one fixed message naming the keys (`Unclassified lazy chunk, add it to the per-screen limits or the deferred shell roots (ADR-0029): ...`; since planning#207 `Unclassified lazy chunk, not reached from a screen the route table loads, the route table or a deferred shell root (ADR-0029): ...`). Failure messages name the bucket: `Lazy screen limit exceeded for <name>`, `Deferred shell limit exceeded`, `Total lazy ceiling exceeded`.
- The file listing labels each lazy file with every bucket that counts it, sorted (`lazy (deferred-shell, nearby)`). `bundle:check` prints one line per bucket with raw and gzip use as percent with one decimal.
- Superseded by the [ADR-0020 amendment of planning#207](0020-first-visit-budget-and-lazy-features.md#amendment-2026-12-14-planning207): every screen the route table loads meets one per-screen limit and adds no line of its own; a new screen raises only `TOTAL_LAZY_CEILING`, by its measured need. Before that: a new screen added its own line to `LAZY_SCREEN_LIMITS` and raises `TOTAL_LAZY_CEILING` by that screen's measured need plus stated headroom, in the PR that adds it, with the owner's approval. A new shell part under `src/shell/` needs no gate edit while the deferred shell and the ceiling have room.

Measured at 287f3a8 (`bun run build`, then the gate's own sizes; gzip is Node `gzipSync` per file, summed):

| Bucket          | Old model (ADR-0023)                                 | Measured, v2                                                                              | New limit        | Headroom (raw / gzip)                        |
| --------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------- | ---------------- | -------------------------------------------- |
| First-visit JS  | 242,433 / 76,537 of 250,000 / 80,000                 | 242,433 / 76,537                                                                          | 250,000 / 80,000 | unchanged                                    |
| First-visit CSS | 19,401 / 4,979 of 20,000 / 6,000                     | 19,401 / 4,979                                                                            | 20,000 / 6,000   | unchanged                                    |
| Nearby          | 87,984 / 24,049 (own files only) of 120,000 / 30,000 | 91,364 / 25,641 (closure; adds the `_src` core chunk, 3,380 / 1,592)                      | 120,000 / 30,000 | 31.3 / 17.0 percent                          |
| Shared          | 20,061 / 8,979 of 27,000 / 12,000                    | removed                                                                                   | removed          |                                              |
| Deferred shell  | none                                                 | 20,061 / 8,979 today; with the lazy nav (572 / 372 JS, 4,243 / 1,270 CSS) 24,876 / 10,621 | 32,000 / 14,000  | 28.6 / 31.8 percent of the need with the nav |
| Total lazy      | none                                                 | 108,045 / 33,028 today; with the lazy nav 112,860 / 34,670                                | 147,000 / 45,000 | 30.2 / 29.8 percent of the need with the nav |
| Worker          | 3,977 / 1,790 of 6,000 / 2,800                       | 3,977 / 1,790                                                                             | 6,000 / 2,800    | unchanged                                    |

- Nearby's limit is not raised: counting its closure uses 3,380 raw / 1,592 gzip more of the same limit, so the bucket is stricter than before.
- The nav was measured on a trial build that loaded `src/shell/SectionNav.tsx` with a dynamic import; the trial was not committed. Lazily loaded, its CSS is 4,243 raw; why the planning#160 static trial added about 8 KB to the entry CSS was not investigated here (Unknown), and the lazy measurement is the one this bucket is sized from. The controls cluster is not built and has no measurement; it is not budgeted beyond the headroom, and if it does not fit, its PR brings its own measured numbers for the owner.
- Headroom is about 30 percent over the measured need, the margin ADR-0023 used. planning#169 adds about 3 KB to the first visit (242,433 to 245,666 raw on its branch), inside the unchanged 250,000.

## Consequences

- Easier: Route, Line and Station can share chunks with Nearby or with each other without a gate edit and without blaming a bucket that did not grow; the failure names the screen whose closure is over. The rev-10 shell has a home that does not touch the first-visit limits.
- Harder: a chunk shared by several screens counts against each, so heavy shared code shows up in every screen that loads it. This is intended: it is the screen's static closure, the code that loads with it (deferred shell parts such as the Maps adapter excluded).
- The total lazy ceiling now bounds the sum of all lazy code; a new screen raises it in its own PR. It is the one number that grows with the product, and each raise is measured and owner-approved.
- Worst case that passes, gzip: 80,000 first-visit JS + 6,000 first-visit CSS + 45,000 total lazy = 131,000, against ADR-0023's 128,000 (80,000 + 6,000 + 30,000 Nearby + 12,000 shared, [metro-116.md](https://github.com/tashfiqul-islam/metro-station-finder/blob/docs-archive-2026-12/docs/evidence/metro-116.md)): 3,000 more, which is the nav's measured need plus headroom. Raw: 250,000 + 20,000 + 147,000 = 417,000, the same as ADR-0023's 417,000. Under ADR-0023 each new screen raised both worst cases by its own limit; now every future screen is inside them until the ceiling is raised.
- Unverified: whether 32,000 / 14,000 fits the controls cluster; it is not built.
- Not covered, as in ADR-0023: font files and third-party scripts.

## Alternatives considered

- Keep the shared allowance and raise it: rejected by the CTO; every new piece of shared code would renegotiate it, and a failure would blame "shared" for a screen's growth.
- Count a shared chunk only once, in the first screen that reaches it: rejected; the result would depend on manifest order and a screen's static closure would be understated.
- Put the nav on the first visit and raise the first-visit CSS limit: rejected; the CTO decision keeps first-visit limits unchanged.
- Name each shell part by exact key (`src/shell/SectionNav.tsx` only): rejected; every rev-10 shell part would need a gate-policy edit although the bucket and the ceiling already bound it. The directory rule is narrow (top-level modules of `src/shell/` only) and screens live under `src/features/`.
- A separate bucket for the old shared roots (reveal, maps, the worker registration, web-vitals) beside the deferred shell: rejected; they are shell-level parts loaded after first paint, which is what the deferred shell is, and a fourth lazy bucket adds a number without adding a bound.
- Count the worker in the total lazy ceiling: rejected; it is not loaded by the page as app code and already has its own limit.

## Confirmation

- `scripts/gates/bundle-budget.test.ts` (Bun, 100 percent lines and functions): two screens importing the same 30 KB chunk pass within their closure limits and the shared chunk fails the screen it pushes over, by name (the same fixture fails "Shared lazy allowance exceeded" on 287f3a8); the total lazy ceiling passes at the limit and fails one byte over, raw and gzip, counting a shared chunk once; the rev-10 nav fixture (`src/shell/SectionNav.tsx` with its CSS) is labelled `deferred-shell`, is not in the first-visit CSS and fails the deferred shell alone one byte over (on 287f3a8 it fails as unclassified); each limit is pinned; lookalike keys of each deferred shell root fail closed; a deferred shell root whose static closure reaches a `src/features/` key fails closed, also when that key is a named screen.
- `scripts/gates/gates.test.ts` runs `scripts/gates/bundle.ts` on built fixtures for the screen, deferred shell, total ceiling and unclassified failures.
- `bun run bundle:check` on the real build prints and enforces every bucket.

## Amendment 2026-12-13 (planning#177): the map layer bucket

CTO ruling of 2026-12-13 on planning#177, recorded in [ADR-0030](0030-persistent-map-layer-and-app-maps-provider.md). This adds a fourth lazy bucket and one classification rule; it supersedes "`src/adapters/maps/index.ts` (the map layer)" as the meaning of "map layer", and the alternative that rejected a fourth bucket as to the map layer only. The deferred shell limit, the total lazy ceiling and every other limit are unchanged.

- Why: ADR-0029 sized "the map layer" as the Maps adapter (about 5.9 KB). The shell's persistent map is the schematic line map, which ADR-0029 did not count: on a trial build it took the deferred shell to 37,506 / 15,205 against 32,000 / 14,000. A bucket of its own also shows the growth of the Google base map (planning#156) on its own.
- Root: the manifest key `src/shell/map/MapLayer.tsx` (exact; a lookalike fails closed as unclassified). Bucket name `map-layer`, line `Map layer: ...`, failure `Map layer limit exceeded: <raw> raw / <gzip> gzip bytes`. It counts its full static closure like any bucket, shared chunks included: the station dataset chunk it shares with Nearby and the Maps adapter counts in all three buckets and once in the total.
- The rule that a shell closure must not reach a `src/features/` key covers the map layer root, with the same fixed message. The line map moved from `src/features/line-map/` to `src/shell/map/` so it holds.
- Classification: a CSS-only manifest key whose stylesheet is already counted in some bucket is classified. Vite gives a stylesheet two roots share a CSS-only key of its own that no chunk imports (here the button stylesheet of Nearby and the map layer); each root lists the file in its `css`, so it is counted. A CSS-only key no root lists, and any other unreached key, still fail closed.
- Limit: measured 21,779 raw / 8,143 gzip (the map layer JS 12,350 / 4,861, its CSS 5,993 / 1,678, the shared button CSS 652 / 335, the dataset chunk 2,784 / 1,269); plus 30 percent, rounded up to the next hundred: 28,400 / 10,600.
- Before and after (`bun run build`, then `bun run bundle:check`; before at `1e162a0` and unchanged at `3fe487d`, after on the planning#177 branch):

| Bucket          | Before           | After            | Limit            |
| --------------- | ---------------- | ---------------- | ---------------- |
| First-visit JS  | 246,152 / 77,865 | 247,270 / 78,283 | 250,000 / 80,000 |
| First-visit CSS | 19,426 / 4,992   | 19,426 / 4,992   | 20,000 / 6,000   |
| Nearby          | 91,364 / 25,630  | 73,465 / 20,617  | 120,000 / 30,000 |
| Deferred shell  | 20,061 / 8,980   | 19,171 / 8,591   | 32,000 / 14,000  |
| Map layer       | none             | 21,779 / 8,143   | 28,400 / 10,600  |
| Total lazy      | 108,049 / 33,020 | 107,815 / 34,216 | 147,000 / 45,000 |

- Worst case that passes is unchanged: the total lazy ceiling still bounds every lazy file.
- Confirmation: `scripts/gates/bundle-budget.test.ts` ("map layer bucket (planning#177)": the closure with shared chunks, at the limit and one byte over in raw and gzip, a lonely CSS-only key still unclassified, lookalike keys, the `src/features/` rule, the pinned limit) and `scripts/gates/gates.test.ts` (a map layer chunk over its limit fails that limit alone).

## Amendment 2026-12-13 (planning#185): the vitals sender is a deferred shell root

CTO ruling of 2026-12-13 on planning#185, a gate-policy change. The deferred shell limit, the total lazy ceiling and every other limit are unchanged.

- Change: `DEFERRED_SHELL_ROOTS` in `scripts/gates/bundle-budget.ts` names `src/vitals-report.ts` (exact; a lookalike fails closed as unclassified). It holds the vitals payload and beacon code (`toPayload`, `sendVital`), moved out of the entry. `src/vitals.ts` keeps the scheduling and the observer registration: the observers still register as soon as the web-vitals chunk is in, and a metric reported before the sender chunk arrives is sent once it does. The sender's request leaves in the same idle task after load as the library's, before any metric exists, so it is normally in long before a page hide. Remaining window (Inferred): a page hidden after the observers report but before the sender chunk has arrived (a slow network in the first seconds after load) loses that report, as a hide before the library arrived already did.
- Also in planning#185: the visible toast (`src/shell/toast-view.tsx`) is a deferred shell part under the existing `src/shell/` rule, and the client build has no modulepreload polyfill ([ADR-0031](0031-browser-support-matrix.md) note).
- Measured (`bun run build`, then `bun run bundle:check`; before at `3a511e7`):

| Bucket         | Before           | After            | Limit            |
| -------------- | ---------------- | ---------------- | ---------------- |
| First-visit JS | 249,426 / 79,185 | 245,727 / 77,894 | 250,000 / 80,000 |
| Deferred shell | 19,179 / 8,609   | 22,859 / 10,605  | 32,000 / 14,000  |
| Total lazy     | 113,139 / 36,628 | 116,853 / 38,557 | 147,000 / 45,000 |

- First-visit headroom is 4,273 raw / 2,106 gzip (4,217 / 2,092 before the review fixes, which moved toast announcements and a fallback expiry into the entry and paid for them with smaller shell code). The CTO set this as planning#185's target after ruling out a trade-off on the sheet drag; planning#160 measures against it.
- Confirmation: `scripts/gates/bundle-budget.test.ts` (the sender is labelled `deferred-shell`, fails the deferred shell one byte over, and its lookalike keys fail closed); `apps/web/src/vitals.test.ts` (the observers register without waiting for the sender, an early metric is sent when it arrives, a failed sender chunk is swallowed); `e2e/vitals.e2e.ts`.

## Amendment 2026-12-14 (planning#197)

The deferred shell limit is 35,800 / 15,400 (was 32,000 / 14,000): the Google base map in the Maps adapter chunk, set to the measured value rounded up to the next hundred. The map-layer gzip limit is 10,900 (raw stays 28,400) and the total lazy gzip ceiling 67,400 (raw stays 196,500). Numbers and measurement in the ADR-0020 amendment of the same date; the model is unchanged.

## Amendment 2026-12-14 (planning#230)

The deferred shell limit is 36,200 / 15,600 (was 35,800 / 15,400) and the total lazy gzip ceiling 67,500 (was 67,400; raw stays 196,500). Reason: Google's Map reference says `fitBounds` "may cause a smooth animation", so under reduced motion Show whole line now moves the camera at once with `moveCamera`. Measured with the change: deferred shell 36,159 / 15,577, +445 raw / +181 gzip on the 35,714 / 15,396 of the ADR-0020 amendment of the same date; total lazy 188,231 / 67,481, +445 / +179 on 187,786 / 67,302. CTO ruling on planning#230: reduced motion is accessibility and is never cut; each bucket the fix pushes over is raised to its measured value rounded up to the next hundred. The model is unchanged.

## Amendment 2026-12-14 (planning#195): the palette bucket

CTO ruling on planning#195, recorded in [ADR-0034](0034-command-palette.md). This adds a fifth lazy bucket, like the map layer's of planning#177, and raises the total lazy ceiling by the palette's measured need; every other limit is unchanged.

- Why: the command palette's trigger and dialog are shell parts, but the deferred shell had 41 raw / 25 gzip bytes left of 36,200 / 15,600, and its limit is not raised for a new part. A top-level module of `src/shell/` is a deferred shell root, so the palette's lazy modules sit one level down, in `src/shell/palette/`, and form a bucket of their own.
- Roots: the manifest keys `src/shell/palette/PaletteTrigger.tsx` (loaded after first paint) and `src/shell/palette/CommandPalette.tsx` (loaded on the first opening), exact; a lookalike, the first-visit launcher and the pure model fail closed as unclassified. Bucket name `palette`, line `Palette: ...`, failure `Palette limit exceeded: <raw> raw / <gzip> gzip bytes`. It counts the full static closure of both roots, shared chunks included, and the `src/features/` rule covers it with the deferred shell's fixed message.
- Limit: measured 24,272 raw / 9,825 gzip after the planning#195 review; the limit is the next hundred above, 24,300 / 9,900, with no further headroom (CTO ruling: raise only by measured need). Before the review it measured 24,091 / 9,797 against 24,200 / 9,900; the review's focus and Escape fixes added 181 raw, and passing the tab icons in instead of importing them took some back.
- Total lazy ceiling: 212,305 / 76,181 at 58bb540 (with planning#191, whose own ceiling was 213,600 / 76,600); 232,497 / 83,525 with the palette after its review; the ceiling is that measured value rounded up to the next hundred, 232,500 / 83,600. The palette's share, 20,192 / 7,344, is its own files, the stylesheets and chunks it shares with screens, and the screens' chunks re-split around them.
- Before and after (`bun run build`, then `bun run bundle:check`; before at 58bb540, after at the PR head):

| Bucket              | Before           | After            | Limit                                   |
| ------------------- | ---------------- | ---------------- | --------------------------------------- |
| First-visit JS      | 247,154 / 78,526 | 249,239 / 79,387 | 250,000 / 80,000 (unchanged)            |
| First-visit CSS     | 19,738 / 5,058   | 19,835 / 5,084   | 20,000 / 6,000 (unchanged)              |
| First-visit preload | 5,695 / 2,688    | 5,948 / 2,808    | 6,200 / 3,000 (unchanged)               |
| Deferred shell      | 36,159 / 15,585  | 36,159 / 15,581  | 36,200 / 15,600 (unchanged)             |
| Map layer           | 28,370 / 10,899  | 28,365 / 10,879  | 28,400 / 10,900 (unchanged)             |
| Palette             | none             | 24,272 / 9,825   | 24,300 / 9,900 (new)                    |
| Total lazy          | 212,305 / 76,181 | 232,497 / 83,525 | 232,500 / 83,600 (was 213,600 / 76,600) |

- Confirmation: `scripts/gates/bundle-budget.test.ts` ("palette bucket (planning#195)": both roots' closures with shared chunks, outside the deferred shell; at the limit and one byte over in raw and gzip; lookalike keys; the `src/features/` rule; the pinned limits).

## Amendment 2026-12-15 (planning#238)

The map layer limit is 28,500 / 11,000 (was 28,400 / 10,900) and the total lazy raw ceiling 232,600 (was 232,500; gzip stays 83,600). Reason: WCAG 2.4.11 Focus Not Obscured. The Google base map (`.gmap`) showed, and its tab stops could take focus, under the schematic line map between Google's first idle and the marks reaching its overlay pane, and it covered the focused map in Chromium. `LineMap` now sets `.line-map--overlay` in the same render as `.map--overlay`, and `.gmap` stays hidden until it is there. Measured with `bun run build`, then `bun run bundle:check`: map layer 28,445 / 10,906, +80 / +27 on 28,365 / 10,879 at 9984ee9; total lazy 232,577 / 83,545, +80 / +20 on 232,497 / 83,525. The fix is already minimal: the diagnostic that names a covering element lives in the e2e helper, not the app, and a `position: relative` tried first was removed as redundant. Each bucket still over is raised to its measured value rounded up to the next hundred. The model is unchanged.

- Confirmation: `scripts/gates/bundle-budget.test.ts` (the pinned limits and the ceiling arithmetic).
