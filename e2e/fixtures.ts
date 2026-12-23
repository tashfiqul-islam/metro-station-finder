import { AxeBuilder } from "@axe-core/playwright";
import { errors, expect, test as base, type Page } from "@playwright/test";

interface Options {
  /** A console error a test provokes on purpose (for example an injected HTTP 500). */
  allowedConsoleError: RegExp | null;
}

export interface ConsoleEntry {
  readonly type: string;
  readonly text: string;
  /** The URL the browser names for the line (for a failed load, the resource's), when it names one. */
  readonly url?: string;
}

/**
 * The console entries that fail a test: every `error` the test does not allow. No browser has an
 * allowance: WebKit's `<select>` menu stylesheet notice (METRO-88) is gone since Playwright 1.66.0
 * WebKit (planning#165), and `e2e/headers.e2e.ts` proves a bare `<select>` now logs nothing. Pure, so
 * the rule that a CSP violation fails a test is checked directly there.
 */
export function consoleProblems(
  entries: readonly ConsoleEntry[],
  allowed: RegExp | null,
  notFoundDocuments: readonly string[] = [],
): string[] {
  const problems: string[] = [];
  // planning#324: each page load answered with a 404 allows one 404 line, and only for that document's own URL.
  const documents = [...notFoundDocuments];
  for (const { type, text, url } of entries) {
    if (type !== "error" || allowed?.test(text) === true) continue;
    const document = NOT_FOUND_LINE.test(text) && url !== undefined ? documents.indexOf(url) : -1;
    if (document >= 0) {
      documents.splice(document, 1);
      continue;
    }
    problems.push(`console.error: ${text}`);
  }
  return problems;
}

/**
 * planning#324: the console line Chromium and WebKit log for a load answered with a 404. A test of the 404 page, or of
 * a page the app answers under a 404 (`/station/<id>` the line lacks), loads such a document on purpose (ADR-0040);
 * the fixture allows the line for that document only, never for a missing script, stylesheet, image or font.
 */
const NOT_FOUND_LINE =
  /^Failed to load resource: the server responded with a status of 404 \(Not Found\)$/u;

/**
 * Every Google host. No test may reach one: the shared fixture aborts and reports any request that no
 * test stub took, so a test that forgets `installMapsStub` fails closed instead of calling Google with
 * the fake key.
 */
export const GOOGLE_HOSTS =
  /^https:\/\/([^/]+\.)?(googleapis|gstatic|google|googleusercontent)\.com\//u;

/**
 * Target: WCAG 2.2 AA. axe-core 4.14.0 tags WCAG 2.0/2.1/2.2 rules by level, and `wcag22aa` is the
 * only tag that selects `target-size` (SC 2.5.8), which axe leaves disabled by default.
 * `best-practice` keeps every rule axe ran before tags were set: a tag filter replaces the default
 * rule set, and without it 27 default rules (landmark-one-main, region, heading-order, ...) drop out. Measured in axe-core 4.14.0 by listing the ids from `axe.getRules()` with `enabled !== false` that `axe.getRules(tags)` lacks.
 */
export const AXE_TAGS = [
  "wcag2a",
  "wcag2aa",
  "wcag21a",
  "wcag21aa",
  "wcag22aa",
  "best-practice",
] as const;

/** Numbers each settle wait, so its performance marks have a name of their own. */
let settleCalls = 0;

/**
 * What one settle poll saw: the animations that blocked it, the document timeline's time (planning#235), how many
 * animations on that timeline were pending (planning#247) and how many finished ones were still listed (planning#277).
 */
interface PollDetail {
  readonly blockedBy: readonly string[];
  readonly timeline: number | null;
  readonly pending: number;
  readonly unrendered: number;
}

/**
 * One settle poll as the stall check reads it: when it ran, the timeline's time, the pending animations and the
 * finished ones still listed.
 */
export interface Poll {
  readonly at: number;
  readonly timeline: number | null;
  readonly pending: number;
  readonly unrendered: number;
}

/**
 * A stall is a run of consecutive polls, lasting at least 1 s, with no rendering update, shown by either sign:
 * - the timeline kept one and the same time (Chromium moves it only in a rendering update);
 * - an animation was pending, or finished but still listed, at every poll (planning#247, planning#277). A pending
 *   animation starts in the next rendering update, and a finished one is dropped in it, but WebKit's timeline keeps
 *   moving without one: both planning#247 hosted failures had every new animation pending at time 0 for the whole 5 s
 *   while the timeline moved, so the first sign alone missed the stall. A frame stall that begins after a transition's
 *   end time leaves it finished and listed instead of pending, which is the same stall.
 * A page that keeps rendering moves the timeline between 50 ms polls and starts each new animation within a frame, so
 * it shows the first sign never and the second only if it creates a new animation before nearly every poll. The second
 * sign counts those animations, not which ones: a page that restarts a transition every frame also has one pending
 * at every poll, and reads as a stall. Gives the last poll's timeline time (the extension waits for a rendering update
 * past it), else null.
 *
 * shortcut: a per-frame restart storm reads as a stall and gets one extension (5 s more) before it fails with
 * `stall: true`; tracking each animation's identity across polls is the upgrade if that ever costs real time.
 */
export function stallTime(polls: readonly Poll[]): number | null {
  let previous: Poll | undefined;
  let frozenSince: Poll | undefined;
  let pendingSince: Poll | undefined;
  let longest = 0;
  for (const poll of polls) {
    if (frozenSince === undefined || poll.timeline === null || poll.timeline !== previous?.timeline)
      frozenSince = poll;
    pendingSince = poll.pending + poll.unrendered === 0 ? undefined : (pendingSince ?? poll);
    longest = Math.max(longest, poll.at - frozenSince.at, poll.at - (pendingSince ?? poll).at);
    previous = poll;
  }
  const last = polls.at(-1)?.timeline ?? null;
  return longest >= 1000 ? last : null;
}

/**
 * Waits until three things hold. No finite animation on the page is running or pending (the notice rises over
 * 280 ms; METRO-125). None is finished but still listed (planning#277): it is dropped only in the next rendering
 * update, and until then WebKit's computed style keeps its last frame's value, part-way. No loaded stylesheet is
 * held back from applying (planning#268: applying it later restyles the page). Each blocker is named with its
 * element (planning#247). Each poll also counts the pending animations and the finished ones still listed: either
 * present at every poll for 1 s means no rendering update came, which is a stall (`stallTime`).
 * Axe reads the colours the page shows at that instant: mid-fade a notice's text is a pale blend and fails
 * contrast, which under load happened in about one run in five. A paused animation is not waited for (it would
 * never finish) and an infinite one (the loading shimmer) is not a state the page settles into. The condition is
 * polled every 50 ms on a timer (planning#204: not on animation frames, which hosted WebKit can stop delivering),
 * so an animation created after the first look is covered; the wait is bounded and never hangs. The wait never
 * changes the page.
 *
 * Stall (planning#235): an animation's time moves only in a rendering update, and hosted WebKit can make none for
 * seconds while timers still run, so a 280 ms fade stays running and a new transition stays pending. If the 5 s wait
 * times out and polls spanning at least 1 s saw no rendering update (`stallTime`: a timeline that stood still, or some
 * animation pending, or finished but still listed, at every poll, planning#247 and planning#277), the wait runs once more, bounded at 5 s, until a rendering update has
 * arrived and the condition holds. A timeline that becomes inactive meanwhile fails it at once. This follows the test
 * runner's stall, not the app: a page that renders and still runs an animation fails at 5 s as before. The exception
 * is a page that restarts a transition every frame: it also has an animation pending at every poll, so it gets the
 * extension and fails at 10 s with `stall: true` (the `shortcut:` on `stallTime`).
 *
 * Diagnostics (METRO-183): every poll leaves a `performance.mark` under a per-call name (cleared once settled or
 * reported) whose detail names the animations that blocked that poll and the timeline's time. On Playwright's
 * timeout the error keeps the original timeout message first, then a JSON report: whether a stall was detected, how
 * often the poll ran and its longest gap (polls that stop mean the page stopped running its timers, not that an
 * animation is stuck), every animation that blocked a poll and those that blocked the last one (one can end between
 * the last poll and the report), and every animation still running; the original error is its `cause`. Each read of
 * the marks has its own 2 s bound. Any other error (a closed page, a destroyed context) is rethrown unchanged.
 */
export async function animationsSettled(page: Page): Promise<void> {
  settleCalls += 1;
  const mark = `e2e-settle-${String(settleCalls)}`;
  let stalledAt: number | null = null;
  try {
    try {
      await settlePolls(page, mark, null);
    } catch (error) {
      if (!(error instanceof errors.TimeoutError)) throw error;
      stalledAt = await stalledTimeline(page, mark);
      if (stalledAt === null) throw error;
      // The runner stalled, not the app: wait once more for a rendering update and the settled page.
      await settlePolls(page, mark, stalledAt);
    }
  } catch (error) {
    if (!(error instanceof errors.TimeoutError)) throw error;
    const report = await unsettledReport(page, mark, stalledAt !== null);
    throw new Error(`${error.message}\nanimationsSettled: ${report}`, { cause: error });
  }
}

/**
 * Polls the settle condition for at most 5 s. With `stalledAt`, the condition also needs the timeline to have moved
 * past that time, so a rendering update has arrived since the stall.
 */
async function settlePolls(page: Page, mark: string, stalledAt: number | null): Promise<void> {
  await page.waitForFunction(
    ({ name, after }) => {
      const now = performance.now();
      const timeline = document.timeline.currentTime;
      // Waiting out a stall needs the timeline to move again; an inactive one never will, so fail now.
      if (after !== null && timeline === null)
        throw new Error(
          "animationsSettled: the document timeline became inactive while waiting out a stall",
        );
      // planning#268: a stylesheet that has loaded but does not apply yet (WebKit holds a newly loaded sheet back
      // while another stylesheet loads) restyles the page when it applies, and starts the transitions that change
      // brings (a theme's colours moving to their new values): the page has not settled while one is held.
      const applied = new Set<StyleSheet>(document.styleSheets);
      const held = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')]
        .filter(({ sheet }) => sheet !== null && !applied.has(sheet))
        .map(({ href }) => `stylesheet held: ${href.split("/").at(-1) ?? href}`);
      const animations = document.getAnimations();
      // planning#277: a finished animation with no effect left is still listed only until the rendering update that
      // drops it. WebKit moves animation time between tasks, so a theme transition reads "finished" while the page,
      // and `getComputedStyle`, still hold the colour of the last rendering update, mid-way.
      const unrendered = animations.filter(
        (animation) =>
          animation.playState === "finished" &&
          animation.effect?.getComputedTiming().progress === null,
      );
      const blockedBy = animations
        .filter(
          (animation) =>
            animation.effect?.getComputedTiming().iterations !== Infinity &&
            (animation.playState === "running" ||
              animation.pending ||
              unrendered.includes(animation)),
        )
        .map((animation) => {
          const what =
            animation instanceof CSSAnimation
              ? animation.animationName
              : animation instanceof CSSTransition
                ? animation.transitionProperty
                : `${animation.constructor.name}#${animation.id}`;
          // planning#247 AC1: the element too, so a report names what moved, not only the property.
          const effect = animation.effect instanceof KeyframeEffect ? animation.effect : null;
          const target = effect?.target;
          return target
            ? `${what} on ${target.tagName.toLowerCase()}${[...target.classList].map((token) => `.${token}`).join("")}${effect?.pseudoElement ?? ""}`
            : what;
        })
        .concat(held);
      const detail: PollDetail = {
        blockedBy,
        timeline: timeline === null ? null : Number(timeline),
        // Only the document timeline's animations start in a rendering update.
        pending: animations.filter(
          (animation) => animation.pending && animation.timeline === document.timeline,
        ).length,
        unrendered: unrendered.length,
      };
      performance.mark(name, { startTime: now, detail });
      const settled =
        blockedBy.length === 0 && (after === null || (detail.timeline ?? after) > after);
      if (settled) performance.clearMarks(name);
      return settled;
    },
    { name: mark, after: stalledAt },
    // A timer, not animation frames: hosted WebKit can deliver no frame for over 5 s (planning#204).
    { timeout: 5000, polling: 50 },
  );
}

/** Answers `page.evaluate` within 2 s, or gives `silent`; a closed or navigated page gives `gone`. */
async function within2s<T>(read: Promise<T>, silent: T, gone: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const quiet = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      resolve(silent);
    }, 2000);
  });
  try {
    return await Promise.race([read.catch(() => gone), quiet]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Reads the polls of one settle wait and gives the stall time `stallTime` finds in them, else null. Every mark is
 * written by `settlePolls` with a numeric `pending` and `unrendered`; one without them means the marks are not ours,
 * so this throws (a guessed count would hide a stall, or invent one).
 */
async function stalledTimeline(page: Page, mark: string): Promise<number | null> {
  const read = page.evaluate(
    (name) =>
      performance.getEntriesByName(name, "mark").map((entry) => {
        const detail: unknown = entry instanceof PerformanceMark ? entry.detail : null;
        const field = (key: string): number | null =>
          typeof detail === "object" &&
          detail !== null &&
          key in detail &&
          typeof Reflect.get(detail, key) === "number"
            ? Number(Reflect.get(detail, key))
            : null;
        return {
          at: entry.startTime,
          timeline: field("timeline"),
          pending: field("pending"),
          unrendered: field("unrendered"),
        };
      }),
    mark,
  );
  const polls = (await within2s(read, [], [])).map(
    ({ at, timeline, pending, unrendered }): Poll => {
      if (pending === null || unrendered === null)
        throw new Error(
          `animationsSettled: a settle mark of ${mark} has no numeric pending or unrendered count`,
        );
      return { at, timeline, pending, unrendered };
    },
  );
  return stallTime(polls);
}

/** What the page shows when `animationsSettled` times out; a page that does not answer within 2 s is reported as such. */
async function unsettledReport(page: Page, mark: string, stallDetected: boolean): Promise<string> {
  const report = page.evaluate(
    ({ name, stall }) => {
      const marks = performance.getEntriesByName(name, "mark");
      const polls = marks.map((entry) => entry.startTime);
      const blockers = marks.map((entry) => {
        const detail: unknown = entry instanceof PerformanceMark ? entry.detail : null;
        const list: unknown =
          typeof detail === "object" && detail !== null && "blockedBy" in detail
            ? detail.blockedBy
            : null;
        return Array.isArray(list)
          ? list.filter((item): item is string => typeof item === "string")
          : [];
      });
      performance.clearMarks(name);
      let longestGap = 0;
      let longestGapAt = 0;
      for (const [index, time] of polls.entries()) {
        const gap = time - (polls[index - 1] ?? time);
        if (gap > longestGap)
          [longestGap, longestGapAt] = [gap, (polls[index - 1] ?? 0) - (polls[0] ?? 0)];
      }
      const unsettled = document
        .getAnimations()
        .filter(
          (animation) =>
            animation.playState === "running" ||
            animation.pending ||
            // planning#277: finished but still listed, so no rendering update has dropped it yet.
            (animation.playState === "finished" &&
              animation.effect?.getComputedTiming().progress === null),
        )
        .map((animation) => {
          const effect = animation.effect instanceof KeyframeEffect ? animation.effect : null;
          const target = effect?.target;
          const timing = effect?.getComputedTiming();
          const currentTime = animation.currentTime;
          return {
            kind: animation.constructor.name,
            name:
              animation instanceof CSSAnimation
                ? animation.animationName
                : animation instanceof CSSTransition
                  ? animation.transitionProperty
                  : animation.id,
            target: target
              ? `${target.tagName.toLowerCase()}.${[...target.classList].join(".")}`
              : null,
            pseudo: effect?.pseudoElement ?? null,
            playState: animation.playState,
            pending: animation.pending,
            iterations: String(timing?.iterations),
            currentTime: typeof currentTime === "number" ? Math.round(currentTime) : null,
            endTime: typeof timing?.endTime === "number" ? Math.round(timing.endTime) : null,
          };
        });
      return JSON.stringify({
        stall,
        polls: polls.length,
        pollSpanMs: Math.round((polls.at(-1) ?? 0) - (polls[0] ?? 0)),
        longestPollGapMs: Math.round(longestGap),
        longestPollGapAtMs: Math.round(longestGapAt),
        sinceFirstPollMs: Math.round(performance.now() - (polls[0] ?? performance.now())),
        visibility: document.visibilityState,
        blockedBy: [...new Set(blockers.flat())],
        lastPollBlockedBy: blockers.at(-1) ?? [],
        unsettled,
      });
    },
    { name: mark, stall: stallDetected },
  );
  return within2s(
    report,
    "the page did not answer within 2 s",
    "the page could not be read (closed or navigated)",
  );
}

/**
 * Axe runs through this one builder, in the guard and in every test. Its `analyze` first waits for the page's
 * finite animations to settle, so no call site reads a half-faded colour; the configuration is unchanged.
 */
export function axeBuilder(page: Page): AxeBuilder {
  const builder = new AxeBuilder({ page }).withTags([...AXE_TAGS]);
  const analyze = builder.analyze.bind(builder);
  builder.analyze = async () => {
    await animationsSettled(page);
    return analyze();
  };
  return builder;
}

/**
 * METRO-169 AC4: the app never puts the user's position into the URL (ADR-0009, ADR-0028). Two digits split by any run of
 * separators in a page URL's path, query or fragment are taken as one (the app's rule in `apps/web/src/privacy.ts`; its
 * own values are station ids). `+` is read as a space, as a query decodes it. A malformed escape throws a URIError.
 */
export function positionInUrl(url: string): boolean {
  const { pathname, search, hash } = new URL(url);
  const text = decodeURIComponent((pathname + search + hash).replaceAll("+", " "));
  return /\d[\s.,;:_+-]+\d/u.test(text);
}

/**
 * Every test fails on any console error or uncaught page error, on a page URL that carries a position, and every
 * page a test leaves open must have zero axe violations in every project.
 */
export const test = base.extend<{ guards: void } & Options>({
  allowedConsoleError: [null, { option: true }],
  guards: [
    async ({ page, allowedConsoleError }, use) => {
      const pageErrors: string[] = [];
      const entries: ConsoleEntry[] = [];
      const unstubbed: string[] = [];
      const positions: string[] = [];
      // URLs the browser loaded as documents (a test's goto, a reload) are the test's own input; a URL the app
      // writes in the page (pushState, replaceState) makes no request, and is the one that must hold no position.
      const loaded = new Set<string>();
      page.on("request", (request) => {
        if (request.isNavigationRequest()) loaded.add(request.url());
      });
      page.on("framenavigated", (frame) => {
        const url = frame.url();
        if (frame !== page.mainFrame() || loaded.has(url)) return;
        // A listener must not throw: a URL that cannot be decoded fails the test with its own message instead.
        try {
          if (positionInUrl(url)) positions.push(`position in the URL: ${url}`);
        } catch {
          positions.push(`URL with a malformed escape: ${url}`);
        }
      });
      page.on("pageerror", (error) => pageErrors.push(`pageerror: ${error.message}`));
      page.on("console", (message) =>
        entries.push({ type: message.type(), text: message.text(), url: message.location().url }),
      );
      // planning#324: main-frame documents answered with a 404, one entry per load.
      const notFoundDocuments: string[] = [];
      page.on("response", (response) => {
        const request = response.request();
        if (
          response.status() === 404 &&
          request.isNavigationRequest() &&
          request.frame() === page.mainFrame()
        )
          notFoundDocuments.push(response.url());
      });
      // Registered first, so a test's own route (the Maps stub) takes precedence over it.
      await page.route(GOOGLE_HOSTS, async (route) => {
        unstubbed.push(`unstubbed Google request to ${new URL(route.request().url()).host}`);
        await route.abort();
      });
      await use();
      const problems = [
        ...pageErrors,
        ...consoleProblems(entries, allowedConsoleError, notFoundDocuments),
        ...unstubbed,
        ...positions,
      ];
      expect(problems, "console and page errors").toEqual([]);
      if (page.url() !== "about:blank") {
        const results = await axeBuilder(page).analyze();
        expect(results.violations, "axe violations").toEqual([]);
      }
    },
    { auto: true },
  ],
});

/**
 * Emulates media features (colour scheme, reduced motion) so they hold for the page's first load of the app.
 * Firefox (Playwright 1.64.1) drops an emulation made before the page's first navigation to a document that
 * sends `Cross-Origin-Opener-Policy: same-origin` (METRO-174): the document gets a new browsing context group
 * and the emulation stays behind, so an OS-dark test silently ran light. Measured here: set before `goto("/")`
 * it is lost; set after one earlier visit to a static file of the same origin, or after the load, it holds
 * (and survives a reload). Chromium and WebKit keep it either way. A real user's OS setting is not affected.
 * Call this in place of `page.emulateMedia` for anything that must apply from the first paint.
 */
export async function emulateMedia(
  page: Page,
  media: Parameters<Page["emulateMedia"]>[0],
): Promise<void> {
  // Firefox only: only Firefox loses the emulation, and on WebKit the visit would fail the test, because WebKit
  // (still with Playwright 1.66.0, build 2405) logs its built-in text-document stylesheet against the CSP for
  // `/robots.txt`, and the fixture allows no console error (planning#165).
  if (page.context().browser()?.browserType().name() === "firefox") await page.goto("/robots.txt");
  await page.emulateMedia(media);
}

/** Whether a media query matches in the page now: the proof that an emulation took (and was not lost, see above). */
export function mediaMatches(page: Page, query: string): Promise<boolean> {
  return page.evaluate((q) => matchMedia(q).matches, query);
}

/**
 * Waits for the first screen after a load (planning#249, planning#251) to be React's and working. The screen is a lazy
 * chunk (ADR-0022) that `load` does not wait for: under CI load the local Worker took over 5 s to answer it while
 * `main` correctly showed its "Loading" status. Every route's page arrives prerendered (planning#244, planning#300,
 * ADR-0037) with its screen `aria-busy`, so the wait never passes before React has committed the route's screen:
 * hydrated on a page without a query, or drawn afresh over the painted page, once its chunk is in, on a page with one
 * (the busy markup is then replaced). Call it before the test's own h1 assertion: a failed chunk or an error screen
 * still fails that assertion.
 *
 * It covers the screen only (planning#255). The shell's map layer and palette trigger are lazy chunks with no pending
 * state, on purpose: they are silent while they load (ADR-0030), and request order does not bound when
 * their responses arrive. `mapReady` and `triggerReady` wait for those.
 */
export async function screenReady(page: Page): Promise<void> {
  const main = page.getByRole("main");
  await expect(main).toBeVisible();
  // No timeout of its own, on purpose: the test timeout bounds it, and it lasts only while the screen shows "Loading".
  await main.getByText("Loading", { exact: true }).waitFor({ state: "detached" });
  await hydrated(page);
}

/**
 * Waits until React has adopted or replaced a prerendered route page (planning#244, planning#300, ADR-0037). The page
 * paints its first screen as HTML, so a visible screen is not yet a working one: the screen is `aria-busy` until React
 * has hydrated it (or, with a query, drawn the route afresh), and a press before then does nothing. A screen React
 * draws itself is never busy, and this returns at once.
 */
export async function hydrated(page: Page): Promise<void> {
  await page.locator(".screen[aria-busy]").waitFor({ state: "detached" });
}

/** The shell's schematic map, drawn by the map layer chunk (planning#177). */
const MAP_NAME = "Schematic map of MRT Line 6";

/**
 * Waits for the shell's map layer, a lazy chunk with no pending state (planning#255). Call it after the load and before
 * the test's own map assertion. No timeout of its own, as in `screenReady`: the test timeout bounds it, and a failed
 * chunk still fails that assertion. It only sequences; it asserts nothing.
 */
export async function mapReady(page: Page): Promise<void> {
  await page.getByRole("application", { name: MAP_NAME, exact: true }).waitFor();
}

/**
 * Waits for the palette trigger, a lazy chunk with no pending state (planning#255): the one search button drawn at this
 * width (the wide one from 1180 px, the icon button below; the other is hidden). Same rules as `mapReady`.
 */
export async function triggerReady(page: Page): Promise<void> {
  // planning#355: Nearby on a phone floats its search card in the header's place and draws no header controls, so
  // there the trigger is in the page but hidden; the chunk has loaded either way.
  const cluster = page.getByRole("group", { name: "App controls", includeHidden: true });
  await cluster
    .getByRole("button", { name: "Search stations and actions", includeHidden: true })
    .first()
    .waitFor({ state: "attached" });
  if (await cluster.isVisible()) {
    await cluster
      .getByRole("button", { name: "Search stations and actions" })
      .filter({ visible: true })
      .waitFor();
  }
}

/**
 * Waits until the page's fonts have loaded, before a test leaves a page that shows mono text (fares, coordinates) with
 * `page.goto` (planning#319). The mono face is fetched once its text is laid out; a navigation while it is in flight
 * makes Firefox abort the fetch (NS_BINDING_ABORTED) and log "downloadable font: download failed" as a console error.
 * Only for such a page: on one without mono text it would start the fetch itself.
 */
export async function fontsLoaded(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.load('600 1em "JetBrains Mono"');
    await document.fonts.ready;
  });
}

export { expect };
