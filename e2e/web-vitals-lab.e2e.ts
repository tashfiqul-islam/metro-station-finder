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
 * Lab web-vitals check: the built app must paint its largest element within 2500 ms and shift at most 0.1.
 *
 * Two observers start before any page script. The page counts as settled when no new entry has arrived for QUIET_MS;
 * hitting SETTLE_CAP_MS fails the test instead of measuring a page that never went quiet. No user input is sent, so no
 * entry is excluded as input-driven.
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
      // Each span is one timer; nothing polls. An entry re-arms the quiet timer through `onEntry`.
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

/** The one measurement helper, for the real check and the controls. */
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

// The first navigation of a fresh browser pays a one-time cost outside the page (host resolution, seconds under load).
// A rider's browser is already running, so one unmeasured load in a throwaway context goes first. At file level it
// runs before whichever test the shuffle puts first. Each measured load is still a first visit: a context has its own
// cache and storage.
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

test.describe("lab web vitals", () => {
  // The first visit with the offline worker allowed, so its registration and precache are in the measured page.
  test.use({ serviceWorkers: "allow" });

  test("The home page loads within LCP 2500 ms and CLS 0.1", async ({ page }) => {
    await load(page);
    const verdict = report(await measure(page));
    expect(verdict.problems, describeVitals(verdict)).toEqual([]);
  });

  // `/` ships its first screen as HTML, so only a render-blocking stylesheet can hold the first paint back.
  test("A render-blocking stylesheet delayed by 3 s is reported as an LCP failure", async ({
    page,
  }) => {
    await page.route("**/assets/index-*.css", async (route) => {
      // A real wait: LCP is a time, so the page must run that long. 3000 ms is 500 ms above the limit.
      await new Promise((resolve) => setTimeout(resolve, 3000));
      await route.continue();
    });
    await load(page);
    const verdict = report(await measure(page));
    expect(verdict.lcp ?? 0).toBeGreaterThan(2500);
    expect(verdict.problems.some((problem) => problem.startsWith("LCP "))).toBe(true);
  });

  test("A late inserted block is reported as a CLS failure", async ({ page }) => {
    // Line's panel holds content at rest; Nearby's has nothing for a block to push.
    await load(page, "/line");
    expect(evaluateVitals(await measure(page)).problems).toEqual([]);
    await page.evaluate(() => {
      const block = document.createElement("div");
      // The shell is a fixed viewport, so a block in <body> would shift nothing. This one is taller than the longest
      // viewport side, so the full shift distance counts.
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
 * The 2,500 ms LCP target on Lighthouse's Slow 4G preset. Each load is a cold first visit on a phone, served gzipped as
 * the edge serves it. The verdict is the median of THROTTLED_RUNS loads, and no load may shift the layout.
 */
test.describe("throttled LCP on Slow 4G", () => {
  test("The median LCP of cold phone loads of the home page on Slow 4G stays within 2,500 ms, with no layout shift", async ({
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
