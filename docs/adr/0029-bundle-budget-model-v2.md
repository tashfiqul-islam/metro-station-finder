# ADR-0029: Bundle budget model v2: per-screen full closure, total lazy ceiling, deferred shell bucket

- Status: Accepted (gate-policy change; the owner accepted by merging on 2026-12-13, PR #171)
- Date: 2026-12-13
- Ticket and specification: metro-station-finder/planning#170; no separate specification, the CTO decision of 2026-12-13 recorded in the ticket is the contract. Supersedes the per-screen ownership rule and the shared lazy allowance of [ADR-0023](0023-bundle-budget-model.md), and the worker amendment's "registration chunk is a shared lazy root" wording; the first-visit JS and CSS limits, the manifest rules, fail-closed classification, the head-script and worker buckets of ADR-0023 stand.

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
- Fail closed is unchanged: a non-first-visit chunk with JS or CSS that no screen and no deferred shell root reaches fails with one fixed message naming the keys (`Unclassified lazy chunk, add it to the per-screen limits or the deferred shell roots (ADR-0029): ...`). Failure messages name the bucket: `Lazy screen limit exceeded for <name>`, `Deferred shell limit exceeded`, `Total lazy ceiling exceeded`.
- The file listing labels each lazy file with every bucket that counts it, sorted (`lazy (deferred-shell, nearby)`). `bundle:check` prints one line per bucket with raw and gzip use as percent with one decimal.
- A new screen adds its own line to `LAZY_SCREEN_LIMITS` and raises `TOTAL_LAZY_CEILING` by that screen's measured need plus stated headroom, in the PR that adds it, with the owner's approval. A new shell part under `src/shell/` needs no gate edit while the deferred shell and the ceiling have room.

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
- Worst case that passes, gzip: 80,000 first-visit JS + 6,000 first-visit CSS + 45,000 total lazy = 131,000, against ADR-0023's 128,000 (80,000 + 6,000 + 30,000 Nearby + 12,000 shared, `docs/evidence/metro-116.md`): 3,000 more, which is the nav's measured need plus headroom. Raw: 250,000 + 20,000 + 147,000 = 417,000, the same as ADR-0023's 417,000. Under ADR-0023 each new screen raised both worst cases by its own limit; now every future screen is inside them until the ceiling is raised.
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
