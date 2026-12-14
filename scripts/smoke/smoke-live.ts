import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";

import { chromium } from "@playwright/test";
import type { Browser, CDPSession, ConsoleMessage, Page, Request } from "@playwright/test";

import {
  MAX_TAB_STOPS,
  addTabStop,
  ciRefusal,
  focusIsIgnored,
  focusedEntry,
  googleRequestsByHost,
  liveReport,
  snapshotEntries,
  typingReachedWidget,
  widgetNodeIds,
} from "./smoke-live-report.ts";
import type { AccessibilityRun, AxEntry, LiveRun, TabEnd } from "./smoke-live-report.ts";
import { smokePort } from "./smoke-port.ts";

/**
 * Owner-run live check (METRO-88), never run by CI or an agent: `bun run smoke:live`. It builds the web app
 * (Vite reads VITE_GOOGLE_MAPS_API_KEY from the environment or the root .env; this script never reads or
 * prints it), serves the build with the real `_headers`, opens Chromium, makes ONE autocomplete selection
 * and ONE route request against real Google, and prints only CSP console messages, request counts, the
 * Maps version, the accessibility roles and names of the search widget and PASS or FAIL (see
 * smoke-live-report.ts). The accessibility reads (METRO-100) go over a DevTools session to the page's own
 * accessibility tree: local, no network request, no extra search. Only roles and names are kept. Chromium is headed unless SMOKE_LIVE_HEADLESS=1.
 */
const web = fileURLToPath(new URL("../../apps/web", import.meta.url));
const vite = fileURLToPath(new URL("../../node_modules/vite/bin/vite.js", import.meta.url));
/** A neighbourhood name, not an address or a person's place, and not a station name (a station name asks Google nothing). */
const QUERY = "Gulshan";

async function waitForServer(origin: string, server: ChildProcess): Promise<void> {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    // The preview child exits at once when it cannot bind its port (strictPort): fail rather than fetch a
    // foreign server that already holds the port.
    if (server.exitCode !== null || server.signalCode !== null) {
      throw new Error("the preview server exited (is the port in use?)");
    }
    try {
      if ((await fetch(origin)).ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("the preview server did not start");
}

/** A DevTools call that has not answered by now is given up on, so a hung call cannot hang the run. */
const CDP_TIMEOUT_MS = 10_000;

async function bounded<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error("timeout"));
    }, CDP_TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The page's accessibility nodes, or null when there is no session, the call fails or times out, or the
 * answer has no `nodes` list (the report then says the read failed).
 */
async function readTree(cdp: CDPSession | null): Promise<unknown> {
  if (cdp === null) return null;
  try {
    const { nodes } = await bounded(cdp.send("Accessibility.getFullAXTree"));
    return Array.isArray(nodes) ? nodes : null;
  } catch {
    return null;
  }
}

/**
 * The DOM node ids of the widget element and everything below it, shadow roots included (`pierce`), or null
 * when the element is not found or the call fails or times out. The accessibility nodes carry the same ids
 * (`backendDOMNodeId`), which is how the report is limited to the widget.
 */
async function readWidgetIds(cdp: CDPSession | null): Promise<ReadonlySet<number> | null> {
  if (cdp === null) return null;
  try {
    const { root } = await bounded(cdp.send("DOM.getDocument", { depth: -1, pierce: true }));
    return widgetNodeIds(root);
  } catch {
    return null;
  }
}

/**
 * Presses Tab and records the focused role and name, up to the cap. The caller runs it on a freshly opened page
 * that nothing has focused yet, so the first press lands on the first focusable control (planning#219: a walk
 * started inside the focused field skipped it, and "Reached by Tab" read "no"). Focus moves while the key is
 * handled, and the tree read below is made after that, so no wait is needed between them.
 */
async function walkTab(
  page: Page,
  cdp: CDPSession | null,
  widgetIds: ReadonlySet<number> | null,
): Promise<{ order: AxEntry[]; end: TabEnd }> {
  let order: readonly AxEntry[] = [];
  for (let press = 0; press < MAX_TAB_STOPS; press += 1) {
    await page.keyboard.press("Tab");
    const tree = await readTree(cdp);
    const focused = focusedEntry(tree, widgetIds);
    const step = addTabStop(
      order,
      focused,
      tree !== null,
      focused === null && focusIsIgnored(tree),
    );
    order = step.order;
    if (step.end !== null) return { order: [...order], end: step.end };
  }
  return { order: [...order], end: "cap reached" };
}

async function main(): Promise<boolean> {
  const refusal = ciRefusal(process.env);
  if (refusal !== null) {
    process.stdout.write(`${refusal}\n`);
    return false;
  }
  // stdio is ignored: build and server output is of no use here and must never be able to echo a key.
  const build = spawnSync(process.execPath, [vite, "build"], { cwd: web, stdio: "ignore" });
  if (build.status !== 0) throw new Error("the build failed; run `bun run build` to see why");
  // METRO-130: the owner's dev key lists http://127.0.0.1:4173/*, so this check keeps 4173 unless SMOKE_PORT is set.
  const port = smokePort(process.env);
  const origin = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [vite, "preview"], {
    cwd: web,
    env: { ...process.env, SMOKE_PORT: String(port) },
    stdio: "ignore",
  });
  const run: { -readonly [K in keyof LiveRun]: LiveRun[K] } = {
    version: null,
    cspMessages: [],
    placesRequests: 0,
    googleBeforeQuery: new Map(),
    placesDuringTabWalk: 0,
    placesAfterQuery: 0,
    routesRequests: 0,
    stationShown: false,
    routeShown: false,
    failedStep: null,
    accessibility: null,
    suggestions: null,
  };
  // Everything after the server starts is inside try/finally, so a launch failure cannot orphan it.
  let browser: Browser | null = null;
  let cdp: CDPSession | null = null;
  try {
    browser = await chromium.launch({ headless: process.env["SMOKE_LIVE_HEADLESS"] === "1" });
    await waitForServer(origin, server);
    const page = await browser.newPage();
    const csp: string[] = [];
    page.on("console", (message: ConsoleMessage) => {
      const text = message.text();
      if (text.includes("Content Security Policy")) csp.push(text);
    });
    let queried = false;
    // URLs seen before the first query, kept in memory only: the report keeps their Google hosts and drops the
    // rest (the query string carries the key).
    const beforeQuery: string[] = [];
    page.on("request", (request: Request) => {
      const url = request.url();
      const { host } = new URL(url);
      if (host === "places.googleapis.com") run.placesRequests += 1;
      if (host === "routes.googleapis.com") run.routesRequests += 1;
      if (!queried) beforeQuery.push(url);
    });
    let step = "open the page";
    try {
      await page.goto(`${origin}/`);
      step = "open the page and find the search field";
      // planning#197: the base map loads Google on page open; Places and Routes still wait for a query
      // (METRO-163). Give the page time to settle before the reads.
      const field = page.getByRole("combobox", { name: "Search a place or station", exact: true });
      await field.waitFor({ state: "visible", timeout: 30_000 });
      await page.waitForTimeout(2000);
      // Accessibility, first read and the Tab walk, before anything is focused: the walk starts from the top of
      // the page (planning#219). The search block is our own markup, read through the browser's tree (the
      // report says when a read fails). Tab does not search.
      step = "read the accessibility tree";
      // From here a read was attempted, so the report prints its lines (failed reads as such).
      let reads: AccessibilityRun = {
        afterAttach: null,
        afterSuggestions: null,
        tabOrder: [],
        tabEnd: "read failed",
      };
      run.accessibility = reads;
      cdp = await bounded(page.context().newCDPSession(page)).catch(() => null);
      const attached = await readTree(cdp);
      const attachedIds = await readWidgetIds(cdp);
      const walk = await walkTab(page, cdp, attachedIds);
      reads = {
        ...reads,
        afterAttach:
          attached === null || attachedIds === null ? null : snapshotEntries(attached, attachedIds),
        tabOrder: walk.order,
        tabEnd: walk.end,
      };
      run.accessibility = reads;
      // The walk focused the field on its way, which may load Places (the field's first focus). Count what
      // arrived so far: a Places request here is focus alone, never typing (expected 0).
      run.placesDuringTabWalk = run.placesRequests;
      // METRO-163: focus the field and type two characters (below the three the rule needs): still no Places
      // request.
      step = "focus the search field and type two characters";
      await field.focus();
      await page.keyboard.type("Gu", { delay: 120 });
      await page.waitForTimeout(1000);
      queried = true;
      step = "type the query so that places are asked for (is VITE_GOOGLE_MAPS_API_KEY set?)";
      await field.fill("");
      // Count what arrived so far as the baseline, so a request seen before typing cannot pass for typing.
      // A request caused by field.click() itself would still satisfy the check; the report prints the walk count.
      const baseline = run.placesRequests;
      step = "type the query";
      await field.click();
      // One input event, so one request after the debounce whatever the machine's speed (typing key by key
      // could straddle the 180 ms pause and send two).
      await field.fill(QUERY);
      // Typing never throws when the inner input was not focused. A Places request proves the keys
      // arrived; wait a bounded time for one. No retry: each attempt would bill.
      const deadline = Date.now() + 10_000;
      while (!typingReachedWidget(baseline, run.placesRequests) && Date.now() < deadline) {
        await page.waitForTimeout(250);
      }
      if (!typingReachedWidget(baseline, run.placesRequests)) {
        step = "typing did not reach Places (no Places request seen)";
        throw new Error("no places request");
      }
      // One request for one input event. The count is read as a difference from before the query, after a short
      // window in which a second request would show up (nothing else is waited for by time).
      await page.waitForTimeout(500);
      run.placesAfterQuery = run.placesRequests - baseline;
      // Read after a Places request went out, so the Maps script has loaded.
      const version: unknown = await page.evaluate("window.google?.maps?.version ?? null");
      run.version = typeof version === "string" ? version : null;
      // planning#219: wait for the first option to show (an observable condition, not a fixed pause), then
      // count. A list that never fills is not thrown on: the count of 0 below fails the report.
      step = "read the suggestion list";
      const options = page
        .getByRole("listbox", { name: "Suggestions", exact: true })
        .getByRole("option");
      await options
        .first()
        .waitFor({ timeout: 10_000 })
        .catch(() => null);
      run.suggestions = {
        expanded: (await field.getAttribute("aria-expanded")) === "true",
        options: await options.count(),
      };
      // Second read, with the suggestions showing.
      const suggested = await readTree(cdp);
      const suggestedIds = await readWidgetIds(cdp);
      reads = {
        ...reads,
        afterSuggestions:
          suggested === null || suggestedIds === null
            ? null
            : snapshotEntries(suggested, suggestedIds),
      };
      run.accessibility = reads;
      step = "choose the first place (ArrowDown, Enter)";
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      step = "show the nearest station";
      await page.getByText("straight-line distance · est.").waitFor({ timeout: 30_000 });
      run.stationShown = true;
      step = "show the walking route";
      await page
        .getByText(/about \d+(\.\d+)? (m|km), \d+ min · est\./u)
        .waitFor({ timeout: 30_000 });
      run.routeShown = true;
    } catch {
      run.failedStep = step;
    }
    run.cspMessages = csp;
    run.googleBeforeQuery = googleRequestsByHost(beforeQuery);
  } finally {
    if (cdp !== null) await bounded(cdp.detach()).catch(() => null);
    await browser?.close();
    server.kill();
  }
  const { lines, pass } = liveReport(run);
  process.stdout.write(`${lines.join("\n")}\n`);
  return pass;
}

try {
  process.exitCode = (await main()) ? 0 : 1;
} catch {
  // Only a fixed line: the cause could carry a URL.
  process.stdout.write("FAIL\nThe live check could not run (build, server or browser setup).\n");
  process.exitCode = 1;
}
