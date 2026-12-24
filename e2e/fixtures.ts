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

/** The console entries that fail a test: every `error` the test does not allow, in every browser. */
export function consoleProblems(
  entries: readonly ConsoleEntry[],
  allowed: RegExp | null,
  notFoundDocuments: readonly string[] = [],
): string[] {
  const problems: string[] = [];
  // Each page load answered with a 404 allows one 404 line, and only for that document's own URL.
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
 * The line Chromium and WebKit log for a load answered with a 404. A test may load such a document on purpose; the
 * line is allowed for that document only, never for a missing script, stylesheet, image or font.
 */
const NOT_FOUND_LINE =
  /^Failed to load resource: the server responded with a status of 404 \(Not Found\)$/u;

/**
 * Every Google host. No test may reach one: the fixture aborts and reports any request no stub took, so a test that
 * forgets `installMapsStub` fails instead of calling Google.
 */
export const GOOGLE_HOSTS =
  /^https:\/\/([^/]+\.)?(googleapis|gstatic|google|googleusercontent)\.com\//u;

/**
 * The target is WCAG 2.2 AA. `wcag22aa` is the only tag that turns on `target-size`, and `best-practice` keeps the
 * default rules (landmarks, heading order) that a tag filter would otherwise drop.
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

/** What one settle poll saw: what blocked it, the timeline's time, and the pending and finished-but-listed counts. */
interface PollDetail {
  readonly blockedBy: readonly string[];
  readonly timeline: number | null;
  readonly pending: number;
  readonly unrendered: number;
}

/** One settle poll as the stall check reads it. */
export interface Poll {
  readonly at: number;
  readonly timeline: number | null;
  readonly pending: number;
  readonly unrendered: number;
}

/**
 * Finds a stall: at least 1 s of consecutive polls with no rendering update. Either the timeline stood still
 * (Chromium moves it only in a rendering update), or every poll saw an animation that a rendering update would have
 * started or dropped (WebKit's timeline moves without one). Returns the last poll's timeline time, else null.
 *
 * shortcut: a page that restarts a transition every frame also reads as a stall and fails after 10 s instead of 5 s;
 * track each animation's identity across polls if that ever costs real time.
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
 * Waits until the page has settled, so axe reads final colours and not a half-faded one. Settled means that no finite
 * animation is running, pending, or finished but still listed (until the next rendering update WebKit's computed style
 * keeps its last mid-way value), and that no loaded stylesheet is still held back. Paused and infinite animations are
 * not waited for. The wait never changes the page.
 *
 * It polls on a timer because hosted WebKit can deliver no frame for seconds. When 5 s pass and the polls show such a
 * stall (`stallTime`), it waits up to 5 s more for a rendering update; a page that renders and still animates fails
 * at 5 s. On a timeout the error adds a JSON report of what blocked the polls and what is still animating.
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
      // WebKit holds a newly loaded stylesheet back while another one loads; applying it restyles the page and starts
      // transitions, so the page has not settled while one is held.
      const applied = new Set<StyleSheet>(document.styleSheets);
      const held = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')]
        .filter(({ sheet }) => sheet !== null && !applied.has(sheet))
        .map(({ href }) => `stylesheet held: ${href.split("/").at(-1) ?? href}`);
      const animations = document.getAnimations();
      // A finished animation is listed until the next rendering update. WebKit moves animation time between tasks, so
      // a transition can read "finished" while the page still shows a colour mid-way.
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
          // The element too, so a report names what moved, not only the property.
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
    // A timer, not animation frames: hosted WebKit can deliver no frame for over 5 s.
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
 * The stall time `stallTime` finds in the polls of one settle wait, else null. Throws on a mark without numeric counts:
 * a guessed count would hide a stall or invent one.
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
            // Finished but still listed: no rendering update has dropped it yet.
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

/** The one axe builder, for the guard and every test. It waits for the page to settle before it reads colours. */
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
 * The app never puts the user's position into the URL. Two digits split by any run of separators in the path, query or
 * fragment count as one, the same rule as `apps/web/src/privacy.ts`. A malformed escape throws a URIError.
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
      // Main-frame documents answered with a 404, one entry per load.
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
 * Emulates media features (colour scheme, reduced motion) from the page's first load of the app; use it in place of
 * `page.emulateMedia`. Firefox drops an emulation made before the first navigation to a document that sends
 * `Cross-Origin-Opener-Policy: same-origin`, so it visits a static file of the same origin first.
 */
export async function emulateMedia(
  page: Page,
  media: Parameters<Page["emulateMedia"]>[0],
): Promise<void> {
  // Firefox only: WebKit logs a CSP error of its own for a text document, which would fail the test.
  if (page.context().browser()?.browserType().name() === "firefox") await page.goto("/robots.txt");
  await page.emulateMedia(media);
}

/** Whether a media query matches in the page now: the proof that an emulation took. */
export function mediaMatches(page: Page, query: string): Promise<boolean> {
  return page.evaluate((q) => matchMedia(q).matches, query);
}

/**
 * Waits until the first screen after a load is React's and working. The screen is a lazy chunk that `load` does not
 * wait for, and the prerendered markup stays `aria-busy` until React takes over. A failed chunk or an error screen
 * still fails the test's own heading assertion. It covers the screen only: `mapReady` and `triggerReady` wait for the
 * shell's lazy chunks, which show nothing while they load.
 */
export async function screenReady(page: Page): Promise<void> {
  const main = page.getByRole("main");
  await expect(main).toBeVisible();
  // No timeout of its own: the test timeout bounds it.
  await main.getByText("Loading", { exact: true }).waitFor({ state: "detached" });
  await hydrated(page);
}

/**
 * Waits until React has taken over a prerendered page. A visible screen is not yet a working one: it is `aria-busy`
 * until then, and a press does nothing.
 */
export async function hydrated(page: Page): Promise<void> {
  await page.locator(".screen[aria-busy]").waitFor({ state: "detached" });
}

/** The shell's schematic map, drawn by the map layer chunk. */
const MAP_NAME = "Schematic map of MRT Line 6";

/** Waits for the shell's map layer, a lazy chunk that shows nothing while it loads. The test timeout bounds it. */
export async function mapReady(page: Page): Promise<void> {
  await page.getByRole("application", { name: MAP_NAME, exact: true }).waitFor();
}

/** Waits for the palette trigger, a lazy chunk like the map layer: the one search button drawn at this width. */
export async function triggerReady(page: Page): Promise<void> {
  // Nearby on a phone draws its search card in the header's place, so there the trigger is attached but hidden.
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
 * Waits for the page's fonts before a test leaves a page that shows mono text (fares, distances) with `page.goto`:
 * Firefox logs a console error when a navigation aborts a font fetch. On a page without mono text it would start the
 * fetch itself, so do not call it there.
 */
export async function fontsLoaded(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.load('600 1em "JetBrains Mono"');
    await document.fonts.ready;
  });
}

export { expect };
