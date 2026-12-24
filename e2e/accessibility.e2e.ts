import { setTimeout as delay } from "node:timers/promises";

import { errors, type CDPSession, type Page } from "@playwright/test";

import { animationsSettled, axeBuilder, expect, stallTime, test } from "./fixtures";
import { expectTabReachesEveryControl, linksAreTabbable } from "./keyboard";

/** Two 16 px buttons touching: fails WCAG 2.2 SC 2.5.8 Target Size (Minimum), axe rule `target-size`. */
const SMALL_TARGETS =
  "<!doctype html><html lang='en'><head><title>t</title></head><body><main><h1>t</h1>" +
  "<button style='width:16px;height:16px;padding:0;margin:0'>a</button>" +
  "<button style='width:16px;height:16px;padding:0;margin:0'>b</button></main></body></html>";
/** No <main> landmark: only the axe best-practice rule `landmark-one-main` (and `region`) objects. */
const NO_LANDMARK =
  "<!doctype html><html lang='en'><head><title>t</title></head><body><div><h1>t</h1><p>x</p></div></body></html>";

const CONTROLS_OK =
  "<!doctype html><html lang='en'><head><title>t</title></head><body><main><h1>t</h1>" +
  "<button>one</button> <input aria-label='field'> <button>two</button></main></body></html>";

/** CONTROLS_OK under a fixed overlay; `script` (`cover` in scope) runs when a button takes focus. */
const covered = (script: string): string =>
  CONTROLS_OK.replace(
    "</main>",
    `</main><div class='cover' style='position:fixed;inset:0 0 0 0;background:#fff;pointer-events:auto'></div><script>addEventListener('focusin',(e)=>{if(e.target.tagName!=='BUTTON')return;const cover=document.querySelector('.cover');${script}});</script>`,
  );

test.describe("axe configuration", () => {
  test("The scan runs the WCAG 2.2 AA tag list plus best-practice", async ({ page }) => {
    await page.setContent(CONTROLS_OK);
    const results = await axeBuilder(page).analyze();
    expect(results.toolOptions).toMatchObject({
      runOnly: {
        type: "tag",
        values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"],
      },
    });
  });

  test("A WCAG 2.2 only rule (2.5.8 target size) is reported", async ({ page }) => {
    await page.setContent(SMALL_TARGETS);
    const results = await axeBuilder(page).analyze();
    expect(results.violations.map((violation) => violation.id)).toContain("target-size");
  });

  test("Best-practice rules that axe runs by default are still reported", async ({ page }) => {
    await page.setContent(NO_LANDMARK);
    const results = await axeBuilder(page).analyze();
    expect(results.violations.map((violation) => violation.id)).toContain("landmark-one-main");
  });
});

/** Black text on white; the script below fades it in from nearly invisible, which axe reads as low contrast. */
const FADING =
  "<!doctype html><html lang='en'><head><title>t</title></head><body style='background:#fff'><main><h1>t</h1>" +
  "<p id='p' style='color:#000'>Fading text</p></main></body></html>";
const fade = (page: Page, options: KeyframeAnimationOptions, pause = false): Promise<void> =>
  page.evaluate(
    ({ timing, paused }) => {
      const animation = document.getElementById("p")?.animate({ opacity: [0.05, 1] }, timing);
      if (paused) animation?.pause();
    },
    { timing: options, paused: pause },
  );
/** Stops or restarts the document timeline (Chromium only): no rendering update moves it. */
const setTimelineRate = (session: CDPSession, playbackRate: number) =>
  session.send("Animation.setPlaybackRate", { playbackRate });
const timelineSession = async (page: Page) => {
  await page.setContent(FADING);
  const session = await page.context().newCDPSession(page);
  await session.send("Animation.enable");
  return session;
};
/** Stops the document timeline and starts a 300 ms fade that therefore never advances. */
const stallTimeline = async (page: Page) => {
  const session = await timelineSession(page);
  await setTimelineRate(session, 0);
  await fade(page, { duration: 300, fill: "forwards" });
  expect(await fadeState(page)).toBe("running");
  return session;
};
/** 97 settle polls about 50 ms apart, with the given pending count and timeline time. */
const settlePolls = (
  pending: (index: number) => number,
  timeline: (index: number) => number | null = (index) => index * 50,
  unrendered: (index: number) => number = () => 0,
) =>
  Array.from({ length: 97 }, (_, index) => ({
    at: 1000 + index * 52,
    timeline: timeline(index),
    pending: pending(index),
    unrendered: unrendered(index),
  }));
const none = () => 0;
const everyOther = (index: number) => (index % 2 === 0 ? 1 : 0);
const fadeState = (page: Page): Promise<string> =>
  page.evaluate(() => document.getAnimations()[0]?.playState ?? "none");

test.describe("animations settle before axe", () => {
  test("A running finite animation is waited for, so axe sees the settled colours", async ({
    page,
  }) => {
    await page.setContent(FADING);
    // Created paused and resumed in one step, so "running" is read at the moment of resuming, not after a delay a
    // stalled machine could stretch; 3 s outlasts a stall and still ends inside the wait's 5 s bound.
    await fade(page, { duration: 3000, fill: "forwards" }, true);
    expect(await fadeState(page)).toBe("paused");
    expect(
      await page.evaluate(() => {
        const animation = document.getAnimations()[0];
        animation?.play();
        return animation?.playState;
      }),
    ).toBe("running");
    const results = await axeBuilder(page).analyze();
    expect(await fadeState(page)).toBe("finished");
    expect(results.violations.map((violation) => violation.id)).not.toContain("color-contrast");
  });

  test("A paused finite animation does not hang the wait", async ({ page }) => {
    await page.setContent(FADING);
    await fade(page, { duration: 1500, fill: "forwards" }, true);
    expect(await fadeState(page)).toBe("paused");
    await animationsSettled(page);
    expect(await fadeState(page)).toBe("paused");
  });

  // WebKit can report a transition as finished while the page still shows its last mid-way colour, until the next
  // rendering update drops it. No browser can be held there on demand, so the page lists a finished one until released.
  test("A finished animation the page still lists is waited for until a rendering update drops it", async ({
    page,
  }) => {
    await page.setContent(FADING);
    await page.evaluate(() => {
      const stale = document.getElementById("p")?.animate({ opacity: [0.05, 1] }, { id: "stale" });
      stale?.finish();
      const listed = document.getAnimations.bind(document);
      Reflect.set(window, "staleListed", true);
      document.getAnimations = () =>
        Reflect.get(window, "staleListed") === true && stale ? [stale] : listed();
    });
    expect(
      await page.evaluate(() => {
        const [animation] = document.getAnimations();
        return [animation?.playState, animation?.effect?.getComputedTiming().progress];
      }),
    ).toEqual(["finished", null]);
    const settling = animationsSettled(page);
    // The wait names the finished animation as what holds it, so it has not settled.
    await expect
      .poll(() =>
        page.evaluate(() =>
          performance
            .getEntriesByType("mark")
            .some(
              (entry) =>
                entry instanceof PerformanceMark &&
                JSON.stringify(entry.detail).includes("Animation#stale"),
            ),
        ),
      )
      .toBe(true);
    await page.evaluate(() => Reflect.set(window, "staleListed", false));
    await settling;
  });

  test("A wait that times out names the unsettled animation and how often it polled", async ({
    page,
  }) => {
    await page.setContent(FADING);
    await page.evaluate(() => {
      document
        .getElementById("p")
        ?.animate({ opacity: [0.05, 1] }, { duration: 60_000, id: "slow" });
    });
    const started = Date.now();
    const failure = await animationsSettled(page).then(
      () => null,
      (error: unknown) => error,
    );
    try {
      expect(failure).toBeInstanceOf(Error);
      const message = failure instanceof Error ? failure.message : "";
      // Playwright's own timeout text comes first, so it shows even where a reporter drops `cause`.
      expect(message).toMatch(/^page\.waitForFunction: Timeout 5000ms exceeded\./u);
      expect(failure instanceof Error ? failure.cause : null).toBeInstanceOf(errors.TimeoutError);
      const report: unknown = JSON.parse(message.slice(message.indexOf("{")));
      // Polled many times over the 5 s, and only the slow fade is named as unsettled.
      expect(report).toMatchObject({
        polls: expect.any(Number),
        unsettled: [{ kind: "Animation", name: "slow", playState: "running" }],
        stall: false,
        blockedBy: ["Animation#slow on p"],
        lastPollBlockedBy: ["Animation#slow on p"],
      });
      // No stall, so no extension: it failed after the 5 s window and the report's own 2 s bound at most.
      expect(Date.now() - started).toBeLessThan(8000);
      expect(report).toHaveProperty("unsettled.length", 1);
      const polls =
        typeof report === "object" && report !== null && "polls" in report ? report.polls : 0;
      expect(Number(polls)).toBeGreaterThan(1);
    } finally {
      // The guard runs axe after the test: end the 60 s fade so its own wait settles.
      await page.evaluate(() => {
        for (const animation of document.getAnimations()) animation.finish();
      });
    }
  });

  test("An infinite animation does not hang the wait", async ({ page }) => {
    await page.setContent(FADING);
    await fade(page, { duration: 1500, iterations: Infinity });
    await animationsSettled(page);
    expect(await fadeState(page)).toBe("running");
  });

  // Hosted WebKit can deliver no animation frame for over 5 s, so the wait must not depend on them.
  test.describe("with no animation frames", () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(() => {
        window.requestAnimationFrame = () => 0;
      });
      await page.route("**/no-frames", (route) =>
        route.fulfill({ contentType: "text/html", body: FADING }),
      );
      await page.goto("/no-frames");
      expect(
        await page.evaluate(
          () =>
            new Promise<string>((resolve) => {
              requestAnimationFrame(() => {
                resolve("frame");
              });
              setTimeout(() => {
                resolve("no frame");
              }, 200);
            }),
        ),
      ).toBe("no frame");
    });

    test("The wait still ends once a finite animation finishes", async ({ page }) => {
      await fade(page, { duration: 1000, fill: "forwards" }, true);
      expect(
        await page.evaluate(() => {
          const animation = document.getAnimations()[0];
          animation?.play();
          return animation?.playState;
        }),
      ).toBe("running");
      await animationsSettled(page);
      expect(await fadeState(page)).toBe("finished");
    });

    test("The wait still times out while a finite animation runs", async ({ page }) => {
      await fade(page, { duration: 60_000 });
      try {
        const failure = await animationsSettled(page).then(
          () => null,
          (error: unknown) => error,
        );
        const message = failure instanceof Error ? failure.message : "";
        expect(message).toMatch(/^page\.waitForFunction: Timeout 5000ms exceeded\./u);
        // The condition kept being checked with no frames: a frame-driven wait checks it once, then stalls.
        const report: unknown = JSON.parse(message.slice(message.indexOf("{")));
        const polls =
          typeof report === "object" && report !== null && "polls" in report ? report.polls : 0;
        expect(Number(polls)).toBeGreaterThan(1);
        expect(await fadeState(page)).toBe("running");
      } finally {
        // The guard runs axe after the test: end the 60 s fade so its own wait settles.
        await page.evaluate(() => {
          for (const animation of document.getAnimations()) animation.finish();
        });
      }
    });
  });

  // An animation's time moves only in a rendering update, which hosted WebKit can withhold for seconds.
  test.describe("with a stalled timeline", () => {
    test.beforeEach(({ browserName }) => {
      test.skip(
        browserName !== "chromium",
        "Only Chromium can stop the document timeline (DevTools protocol)",
      );
    });

    test("A stall that ends inside the extension settles", async ({ page }) => {
      const session = await stallTimeline(page);
      const settling = animationsSettled(page);
      // The stall ends after the first 5 s window, inside the extension: the runner's stall is a span of time.
      await delay(6000);
      await setTimelineRate(session, 1);
      await settling;
      expect(await fadeState(page)).toBe("finished");
    });

    test("A stall that ends near the end of the first window settles", async ({ page }) => {
      const session = await stallTimeline(page);
      const settling = animationsSettled(page);
      // Resumed at 4.8 s, the 300 ms fade ends after the 5 s window: only the extension lets it settle.
      await delay(4800);
      await setTimelineRate(session, 1);
      await settling;
      expect(await fadeState(page)).toBe("finished");
    });

    test("A stall that starts mid-window settles once it ends", async ({ page }) => {
      const session = await timelineSession(page);
      await fade(page, { duration: 3000, fill: "forwards" });
      const settling = animationsSettled(page);
      // The page renders for 1.5 s, then stalls until 6 s with the fade half done.
      await delay(1500);
      await setTimelineRate(session, 0);
      await delay(4500);
      await setTimelineRate(session, 1);
      await settling;
      expect(await fadeState(page)).toBe("finished");
    });

    test("A stall that never ends fails and says so", async ({ page }) => {
      const session = await stallTimeline(page);
      const started = Date.now();
      const failure = await animationsSettled(page).then(
        () => null,
        (error: unknown) => error,
      );
      try {
        const message = failure instanceof Error ? failure.message : "";
        expect(message).toMatch(/^page\.waitForFunction: Timeout 5000ms exceeded\./u);
        // Both windows ran: the first 5 s and the 5 s extension.
        expect(Date.now() - started).toBeGreaterThanOrEqual(10_000);
        const report: unknown = JSON.parse(message.slice(message.indexOf("{")));
        expect(report).toMatchObject({ stall: true, lastPollBlockedBy: ["Animation# on p"] });
      } finally {
        // The guard runs axe after the test: let the timeline run so its own wait settles.
        await setTimelineRate(session, 1);
      }
    });
  });

  // Hosted WebKit can also move the timeline and still start no transition. No browser can be held there on demand, so
  // the check is fed the poll shapes such a run reports.
  test("The stall check tells a stalled page from one that renders", () => {
    const cases = [
      ["an animation pending at every poll", settlePolls(() => 4), 96 * 50],
      ["a finished animation listed at every poll", settlePolls(none, undefined, () => 1), 96 * 50],
      [
        "a finished animation dropped within a poll",
        settlePolls(none, undefined, everyOther),
        null,
      ],
      [
        "a timeline that stands still for 1 s",
        settlePolls(none, (index) => (index < 40 ? index * 50 : 2000)),
        2000,
      ],
      ["pending animations that start within a poll", settlePolls(everyOther), null],
      ["an animation pending for under 1 s", settlePolls((index) => (index < 19 ? 1 : 0)), null],
      [
        "an inactive timeline",
        settlePolls(
          () => 4,
          () => null,
        ),
        null,
      ],
    ] as const;
    for (const [name, polls, expected] of cases) expect(stallTime(polls), name).toBe(expected);
  });
});

test.describe("the keyboard check", () => {
  test("A changed control count fails with instructions", async ({ page }) => {
    await page.setContent(CONTROLS_OK);
    await expect(expectTabReachesEveryControl(page, { expected: 0 })).rejects.toThrow(
      /controls changed: found 3, pinned 0.*Set expected to 3/su,
    );
  });

  test("Tab reaches every control with a visible focus indicator", async ({ page }) => {
    await page.setContent(CONTROLS_OK);
    expect(await expectTabReachesEveryControl(page, { expected: 3 })).toBe(3);
  });

  test("Links are checked where this browser Tabs to them", async ({ page }) => {
    test.skip(!(await linksAreTabbable(page)), "this browser does not Tab to links by default");
    await page.setContent(CONTROLS_OK.replace("<button>one", "<a href='#x'>link</a> <button>one"));
    expect(await expectTabReachesEveryControl(page, { expected: 4 })).toBe(4);
  });

  test("A control taller than the viewport passes on its visible part", async ({ page }) => {
    await page.setContent(CONTROLS_OK.replace("<button>one", "<button style='height:4000px'>one"));
    expect(await expectTabReachesEveryControl(page, { expected: 3 })).toBe(3);
  });

  test("A cover gone a frame after focus passes, as the app's own focus scroll does", async ({
    page,
  }) => {
    await page.setContent(covered("requestAnimationFrame(()=>cover?.remove());"));
    expect(await expectTabReachesEveryControl(page, { expected: 3 })).toBe(3);
  });

  // The message names the control and what covers it, so a hosted failure carries its cause.
  const COVERED = /control 0 \(button\) is not covered \(first covering element: div\.cover\)/u;
  for (const [name, html, message] of [
    [
      "a control whose focus is hidden",
      CONTROLS_OK.replace("<main>", "<style>button:focus{outline:none}</style><main>"),
      /focus indicator/u,
    ],
    [
      "focus that looks the same as unfocused",
      CONTROLS_OK.replace(
        "<main>",
        "<style>button{box-shadow:0 0 0 2px red}button:focus{outline:none}</style><main>",
      ),
      /focus indicator/u,
    ],
    ["a focused control under a fixed overlay", covered(""), COVERED],
    [
      "a control still covered a second after it takes focus",
      covered("setTimeout(()=>cover?.remove(),1000);"),
      COVERED,
    ],
    [
      "a keyboard trap",
      CONTROLS_OK.replace(
        "<button>two</button>",
        "<button id='trap'>two</button><script>document.getElementById('trap').addEventListener('keydown',(e)=>{if(e.key==='Tab'){e.preventDefault();}})</script>",
      ),
      /keyboard trap/u,
    ],
    [
      "a positive tabindex",
      CONTROLS_OK.replace("<button>", "<button tabindex='2'>"),
      /positive tabindex/u,
    ],
  ] as const)
    test(`The check fails on ${name}`, async ({ page }) => {
      await page.setContent(html);
      await expect(expectTabReachesEveryControl(page, { expected: 3 })).rejects.toThrow(message);
    });

  test("The check fails on a focusable element the selector missed", async ({ page }) => {
    await page.setContent(CONTROLS_OK);
    await expect(
      expectTabReachesEveryControl(page, { expected: 0, selector: "button.none" }),
    ).rejects.toThrow(/Tab focuses nothing/u);
  });
});

/** A probe page for the keyboard check: a first button, then the control under test. */
const probePage = (control: string): string =>
  `<!doctype html><title>probe</title><style>:focus-visible { outline: 3px solid black; } .off { pointer-events: none; }</style><button>first</button>${control}`;

test.describe("pointer events of a focused control", () => {
  test("A focused control that takes no pointer events fails the keyboard check", async ({
    page,
  }) => {
    await page.setContent(probePage('<button class="off">second</button>'));
    await expect(
      expectTabReachesEveryControl(page, { expected: 2, selector: "button" }),
    ).rejects.toThrow("control 1 takes pointer events");
  });

  test("Only the line map's keyboard stop is exempt, by its role and class", async ({ page }) => {
    const MAP =
      '<svg class="map off" role="application" tabindex="0" width="120" height="80" aria-label="map"><rect width="120" height="80" /></svg>';
    await page.setContent(probePage(MAP));
    expect(await expectTabReachesEveryControl(page, { expected: 2, selector: "button, svg" })).toBe(
      2,
    );
    // The same svg without the role, or without the class, is not exempt.
    for (const other of [
      MAP.replace(' role="application"', ""),
      MAP.replace('class="map off"', 'class="off"'),
    ]) {
      await page.setContent(probePage(other));
      await expect(
        expectTabReachesEveryControl(page, { expected: 2, selector: "button, svg" }),
      ).rejects.toThrow("control 1 takes pointer events");
    }
  });
});
