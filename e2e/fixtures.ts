import { AxeBuilder } from "@axe-core/playwright";
import { errors, expect, test as base, type Page } from "@playwright/test";

interface Options {
  /** A console error a test provokes on purpose (for example an injected HTTP 500). */
  allowedConsoleError: RegExp | null;
}

export interface ConsoleEntry {
  readonly type: string;
  readonly text: string;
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
): string[] {
  const problems: string[] = [];
  for (const { type, text } of entries) {
    if (type !== "error" || allowed?.test(text) === true) continue;
    problems.push(`console.error: ${text}`);
  }
  return problems;
}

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

declare global {
  interface Window {
    /**
     * For the running `animationsSettled` call (its mark name): when it first saw each animation that kept the page
     * from settling (planning#235). Cleared once settled; a later call starts afresh.
     */
    e2eSettleSeen?: { call: string; seen: WeakMap<Animation, number> } | undefined;
  }
}

/** Numbers each settle wait, so its performance marks have a name of their own. */
let settleCalls = 0;

/**
 * Waits until no finite animation on the page is running or pending (the notice rises over 280 ms; METRO-125).
 * Axe reads the colours the page shows at that instant: mid-fade a notice's text is a pale blend and fails
 * contrast, which under load happened in about one run in five. An animation's time moves only in a rendering
 * update, so while hosted WebKit renders nothing a 280 ms fade stays running (and pending) for seconds
 * (planning#235). Once its whole duration has passed on the wall clock since the wait first saw it, the wait calls
 * `finish()`, which shows its end state without a frame. A paused animation is not waited for (it would
 * never finish) and an infinite one (the loading shimmer) is not a state the page settles into.
 * The condition is polled every 50 ms on a timer (planning#204: not on animation frames, which hosted WebKit can stop
 * delivering), so an animation created after the first look is covered; the wait is bounded and never hangs.
 *
 * Diagnostics (METRO-183): every poll leaves a `performance.mark` under a per-call name (cleared once settled or
 * reported) whose detail names the animations that blocked that poll. On Playwright's timeout the error keeps the
 * original timeout message first, then a JSON report of how often the poll ran and its longest gap (polls that stop
 * mean the page stopped running its timers, not that an animation is stuck), every animation that blocked a poll and
 * those that blocked the last one (planning#235: one can end between the last poll and the report), and every
 * animation still running; the original error is its `cause`. The report is read with
 * its own 2 s bound. Any other error (a closed page, a destroyed context) is rethrown unchanged.
 */
export async function animationsSettled(page: Page): Promise<void> {
  settleCalls += 1;
  const mark = `e2e-settle-${String(settleCalls)}`;
  try {
    await page.waitForFunction(
      (name) => {
        const now = performance.now();
        if (window.e2eSettleSeen?.call !== name)
          window.e2eSettleSeen = { call: name, seen: new WeakMap() };
        const { seen } = window.e2eSettleSeen;
        const blocking = document.getAnimations().filter((animation) => {
          const timing = animation.effect?.getComputedTiming();
          if (
            timing?.iterations === Infinity ||
            (animation.playState !== "running" && !animation.pending)
          )
            return false;
          const first = seen.get(animation) ?? now;
          seen.set(animation, first);
          // planning#235: its whole duration has passed since this wait first saw it, but no rendering update
          // advanced it. Finish it, so the page shows the end state that update would have shown. A rate of 0 or
          // below never reaches the end, so it is only waited for.
          if (
            animation.playbackRate > 0 &&
            now - first >= Number(timing?.endTime ?? 0) / animation.playbackRate
          )
            animation.finish();
          return animation.playState === "running" || animation.pending;
        });
        // Each poll's mark names what blocked it, so a timeout report shows it even if it ended since (planning#235).
        performance.mark(name, {
          startTime: now,
          detail: blocking.map((animation) =>
            animation instanceof CSSAnimation
              ? animation.animationName
              : animation instanceof CSSTransition
                ? animation.transitionProperty
                : `${animation.constructor.name}#${animation.id}`,
          ),
        });
        const settled = blocking.length === 0;
        if (settled) {
          performance.clearMarks(name);
          window.e2eSettleSeen = undefined;
        }
        return settled;
      },
      mark,
      // A timer, not animation frames: hosted WebKit can deliver no frame for over 5 s (planning#204).
      { timeout: 5000, polling: 50 },
    );
  } catch (error) {
    if (!(error instanceof errors.TimeoutError)) throw error;
    throw new Error(`${error.message}\nanimationsSettled: ${await unsettledReport(page, mark)}`, {
      cause: error,
    });
  }
}

/** What the page shows when `animationsSettled` times out; a page that does not answer within 2 s is reported as such. */
async function unsettledReport(page: Page, mark: string): Promise<string> {
  const report = page.evaluate((name) => {
    const marks = performance.getEntriesByName(name, "mark");
    const polls = marks.map((entry) => entry.startTime);
    const blockers = marks.map((entry) =>
      entry instanceof PerformanceMark && Array.isArray(entry.detail)
        ? entry.detail.filter((item): item is string => typeof item === "string")
        : [],
    );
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
      .filter((animation) => animation.playState === "running" || animation.pending)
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
  }, mark);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silent = new Promise<string>((resolve) => {
    timer = setTimeout(() => {
      resolve("the page did not answer within 2 s");
    }, 2000);
  });
  try {
    return await Promise.race([
      report.catch(() => "the page could not be read (closed or navigated)"),
      silent,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Axe runs through this one builder, in the guard and in every test. Its `analyze` first settles the page's
 * finite animations, so no call site reads a half-faded colour; the configuration is unchanged.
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
      page.on("console", (message) => entries.push({ type: message.type(), text: message.text() }));
      // Registered first, so a test's own route (the Maps stub) takes precedence over it.
      await page.route(GOOGLE_HOSTS, async (route) => {
        unstubbed.push(`unstubbed Google request to ${new URL(route.request().url()).host}`);
        await route.abort();
      });
      await use();
      const problems = [
        ...pageErrors,
        ...consoleProblems(entries, allowedConsoleError),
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

export { expect };
