import { readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { devices, type Page } from "@playwright/test";

import { isRecord } from "../scripts/lib/guards";
import { startGzipProxy } from "../scripts/smoke/gzip-proxy";
import {
  SLOW_4G,
  THROTTLED_RUNS,
  bytesPerSecond,
  cumulativeLayoutShift,
  describeThrottledLcp,
  describeVitals,
  evaluateThrottledLcp,
  evaluateVitals,
  type LayoutShift,
  type ThrottledLoad,
  type VitalsMeasurement,
} from "../scripts/smoke/vitals-lab";
import { expect, test } from "./fixtures";
import { installMapsStub, workerMayControl } from "./maps-stub";

/**
 * Lab web-vitals check (METRO-44 part C): the built app, served as every other journey is served, with the
 * Maps script stubbed (no Google request), must paint its largest element within 2500 ms and shift at most
 * 0.1. Chromium only (playwright.config.ts).
 *
 * Collection: an init script starts two PerformanceObservers before any page script runs
 * (`largest-contentful-paint` and `layout-shift`, both `buffered: true`) and records the entries.
 * Settle: after `load`, the shell heading is visible, fonts are ready and two animation frames have run,
 * the page counts as settled once no new LCP or layout-shift entry has arrived for QUIET_MS (observed
 * entries, not a guessed sleep), capped at SETTLE_CAP_MS; hitting the cap fails the test instead of
 * measuring a page that never went quiet. No user input is sent, so no entry is excluded as input-driven.
 */
const QUIET_MS = 500;
const SETTLE_CAP_MS = 10_000;

declare global {
  interface Window {
    vitalsLab: {
      lcp: number[];
      shifts: unknown[];
      lastEntryAt: number;
      onEntry?: (() => void) | undefined;
    };
  }
}

async function observe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const state: Window["vitalsLab"] = {
      lcp: [],
      shifts: [],
      lastEntryAt: performance.now(),
    };
    Reflect.set(window, "vitalsLab", state);
    const watch = (type: string, onEntry: (entry: PerformanceEntry) => void) => {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) onEntry(entry);
        state.lastEntryAt = performance.now();
        state.onEntry?.();
      }).observe({ type, buffered: true });
    };
    watch("largest-contentful-paint", (entry) => state.lcp.push(entry.startTime));
    watch("layout-shift", (entry) => {
      if (!("value" in entry && "hadRecentInput" in entry)) return;
      // Typed unknown here; `isShift` validates every recorded entry on the Node side.
      state.shifts.push({
        startTime: entry.startTime,
        value: entry.value,
        hadRecentInput: entry.hadRecentInput,
      });
    });
  });
}

/** Waits for the quiet window described above; resolves false when the cap is reached first. */
async function settle(page: Page): Promise<boolean> {
  return page.evaluate(
    async ({ quietMs, capMs }) => {
      const state = window.vitalsLab;
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      await document.fonts.ready;
      // The quiet window and the cap are the definition of "settled" (a span with no new entry), so each is one
      // timer; nothing polls. An entry re-arms the quiet timer through `onEntry` (METRO-131).
      state.lastEntryAt = Math.max(state.lastEntryAt, performance.now());
      return new Promise<boolean>((resolve) => {
        let quiet = 0;
        const cap = setTimeout(() => {
          clearTimeout(quiet);
          state.onEntry = undefined;
          resolve(false);
        }, capMs);
        const arm = () => {
          clearTimeout(quiet);
          quiet = window.setTimeout(() => {
            clearTimeout(cap);
            state.onEntry = undefined;
            resolve(true);
          }, quietMs);
        };
        state.onEntry = arm;
        arm();
      });
    },
    { quietMs: QUIET_MS, capMs: SETTLE_CAP_MS },
  );
}

function isShift(item: unknown): item is LayoutShift {
  return (
    isRecord(item) &&
    typeof item["startTime"] === "number" &&
    typeof item["value"] === "number" &&
    typeof item["hadRecentInput"] === "boolean"
  );
}

/** The one measurement helper, used by the real check and by both negative proofs. */
async function measure(page: Page): Promise<VitalsMeasurement> {
  expect(
    await settle(page),
    `the page stayed quiet for ${QUIET_MS} ms within ${SETTLE_CAP_MS} ms`,
  ).toBe(true);
  const raw: unknown = JSON.parse(
    await page.evaluate(() => JSON.stringify(Reflect.get(window, "vitalsLab"))),
  );
  if (!isRecord(raw) || !Array.isArray(raw["lcp"]) || !Array.isArray(raw["shifts"]))
    throw new Error("the vitals observers recorded nothing");
  const lcp = raw["lcp"].findLast((value): value is number => typeof value === "number");
  return { lcp: lcp ?? null, shifts: raw["shifts"].filter(isShift) };
}

async function load(page: Page, path: "/" | "/line" = "/"): Promise<void> {
  await observe(page);
  workerMayControl(page);
  await installMapsStub(page);
  await page.goto(path, { waitUntil: "load" });
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: path === "/" ? "Nearest Metro station" : "Line 6",
    }),
  ).toBeVisible();
}

function report(measurement: VitalsMeasurement): ReturnType<typeof evaluateVitals> {
  const verdict = evaluateVitals(measurement);
  const line = describeVitals(verdict);
  // Printed so the hosted log carries the numbers; annotated so the HTML report does too.
  console.log(line);
  test.info().annotations.push({ type: "web-vitals-lab", description: line });
  return verdict;
}

// planning#250, planning#258: the first navigation of a freshly launched browser pays a one-time cost outside the page.
// Under CPU load its host-resolution phase took 2.2 to 2.3 s, so that one load measured 3,236 and 4,372 ms, while the
// next load, in a new context of the same browser, spent 0 to 1 ms there. A rider's browser is already running, and
// LCP is the page's own paint time, so one unmeasured load in a throwaway context runs first. It is at file level, so
// it runs before whichever test comes first (the order is shuffled) and every measured load of both groups meets a
// warm browser. What is shared: the warmed cost survives a new context (Confirmed, measured in planning#250); the
// browser process and its network service, with the resolver's configuration read and IPv6 reachability check, are
// the likely holder (Inferred from a Chromium NetLog). Not shared: each context has its own HTTP cache, cookies and
// service worker (Context7-verified, `Browser.newContext`), and Inferred, its own socket pool and host cache, so every
// measured load is still a first visit. The warm-up also sends the preview server its first requests; that is an
// unmeasured side effect, not a goal. It does not reach the throttled group's gzip proxy, which starts in that test.
test.beforeAll(async ({ browser }) => {
  const { baseURL } = test.info().project.use;
  if (baseURL === undefined) throw new Error("The lab project has no baseURL");
  const context = await browser.newContext({ baseURL, serviceWorkers: "block" });
  try {
    await load(await context.newPage());
  } finally {
    await context.close();
  }
});

test.describe("lab web vitals (METRO-44 part C)", () => {
  // METRO-106: the lab measures the first visit with the offline shell worker allowed (the project default
  // blocks it), so the registration code and the precache that follow load and idle are in the measured page.
  // Nothing here asks for a Google request (the worker is not controlling Playwright route stubs in WebKit,
  // and this spec is Chromium only, but the rule holds anyway).
  test.use({ serviceWorkers: "allow" });

  test("METRO-44 / loads within LCP 2500 ms and CLS 0.1", async ({ page }) => {
    await load(page);
    const verdict = report(await measure(page));
    expect(verdict.problems, describeVitals(verdict)).toEqual([]);
  });

  // planning#244 (ADR-0037): `/` ships its first screen as HTML, so the main script no longer gates the first paint and
  // delaying it cannot delay LCP. The entry's stylesheet is render-blocking: nothing paints until it arrives, so
  // delaying it is the control that still holds the first paint back. The intent is unchanged: a late first paint
  // must be reported as an LCP failure.
  test("METRO-44 control: a render-blocking stylesheet delayed by 3 s is reported as an LCP failure", async ({
    page,
  }) => {
    await page.route("**/assets/index-*.css", async (route) => {
      // Documented unavoidable clock (METRO-131): the thing under test is a time measurement (LCP above 2500 ms),
      // so the page must really run that long. A test-controlled gate cannot replace it: releasing one at
      // "LCP is over 2500 ms" would itself need the clock. 3000 ms keeps 500 ms above the limit.
      await new Promise((resolve) => setTimeout(resolve, 3000));
      await route.continue();
    });
    await load(page);
    const verdict = report(await measure(page));
    expect(verdict.lcp ?? 0).toBeGreaterThan(2500);
    expect(verdict.problems.some((problem) => problem.startsWith("LCP "))).toBe(true);
  });

  test("METRO-44 control: a late inserted block is reported as a CLS failure", async ({ page }) => {
    // planning#355: on Line, whose panel holds visible content at rest; Nearby at rest floats its card over the map
    // with nothing in the panel's flow for a block to push.
    await load(page, "/line");
    expect(evaluateVitals(await measure(page)).problems).toEqual([]);
    await page.evaluate(() => {
      const block = document.createElement("div");
      // The app is a fixed full-viewport shell, so a block added to <body> would shift nothing. Put the block at
      // the top of the panel's scroll content, which moves all of the visible panel. At 2,000 px it is taller than
      // the longest viewport side (1,280 px), so the full shift distance counts and the score clears 0.1 with margin.
      block.style.height = "2000px";
      document.querySelector(".panel__body")?.prepend(block);
    });
    const verdict = report(await measure(page));
    expect(verdict.cls).toBeGreaterThan(0.1);
    expect(verdict.problems.some((problem) => problem.startsWith("CLS "))).toBe(true);
  });
});

/** `/` and every file of the built client, as absolute paths: the only paths the gzip front forwards. */
function builtPaths(): string[] {
  const root = "apps/web/dist/client";
  const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) =>
    entry.isFile(),
  );
  return [
    "/",
    ...files.map(
      (entry) => "/" + relative(root, join(entry.parentPath, entry.name)).split(sep).join("/"),
    ),
  ];
}

/** Lighthouse's DevTools-throttling Slow 4G preset through the Chrome DevTools Protocol, for the page's whole life. */
async function throttle(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: SLOW_4G.latencyMs,
    downloadThroughput: bytesPerSecond(SLOW_4G.downloadKbps),
    uploadThroughput: bytesPerSecond(SLOW_4G.uploadKbps),
  });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: SLOW_4G.cpuSlowdown });
}

/**
 * planning#244 (ADR-0036, ADR-0037): the 2,500 ms LCP target on Lighthouse's DevTools Slow 4G preset. The check fails when
 * the median exceeds LCP_LIMIT_MS (the target itself since the prerendered `/`), and on any load with CLS
 * above 0.1. Each load is a cold first visit on a phone: a new context (empty cache, no service worker), the Pixel 7
 * viewport (412 px wide), Slow 4G network and CPU throttling, and the app served gzip-encoded as the edge serves it (`scripts/smoke/gzip-proxy.ts`). LCP is collected and
 * settled exactly as above. The verdict is the median of THROTTLED_RUNS loads (`scripts/smoke/vitals-lab.ts`).
 */
test.describe("throttled LCP on Slow 4G (planning#244)", () => {
  test("planning#244 / the median LCP of cold phone loads on Slow 4G stays within the 2,500 ms target, with no layout shift", async ({
    browser,
    baseURL,
  }) => {
    // Seven loads of a few seconds each, one after another so they never share the CPU.
    test.setTimeout(150_000);
    if (baseURL === undefined) throw new Error("The lab project has no baseURL");
    const proxy = await startGzipProxy(baseURL, builtPaths());
    const loads: ThrottledLoad[] = [];
    try {
      for (let run = 0; run < THROTTLED_RUNS; run += 1) {
        const context = await browser.newContext({
          ...devices["Pixel 7"],
          baseURL: proxy.origin,
          serviceWorkers: "block",
        });
        try {
          const page = await context.newPage();
          await throttle(page);
          await load(page);
          const { lcp, shifts } = await measure(page);
          loads.push({ lcp, cls: cumulativeLayoutShift(shifts) });
        } finally {
          await context.close();
        }
      }
    } finally {
      await proxy.close();
    }
    const verdict = evaluateThrottledLcp(loads);
    const line = describeThrottledLcp(verdict);
    console.log(line);
    test.info().annotations.push({ type: "web-vitals-lab", description: line });
    expect(verdict.problems, line).toEqual([]);
  });
});
