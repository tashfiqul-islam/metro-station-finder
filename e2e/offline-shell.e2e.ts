import { readFileSync, readdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, join } from "node:path";

import type { BrowserContext, Locator, Page } from "@playwright/test";

import { axeBuilder, expect, mapReady, screenReady, test } from "./fixtures";
import { installMapsStub, placeSearch, workerMayControl } from "./maps-stub";

/**
 * METRO-106 (ADR-0024): the offline app shell, in the real build. The first group runs against the same
 * server as every journey (Worker, `_headers`, the enforced CSP); the update group runs against a small
 * static server over the same `dist/client` so a second "deploy" can be swapped in. No Google request is
 * made: `installMapsStub` answers or aborts them, and the worker never intercepts another origin.
 */
test.use({ serviceWorkers: "allow" });

/**
 * Playwright's route stubs are not applied to a page that a worker controls in every browser (WebKit let the
 * real Maps script through during development of this spec), so nothing here may provoke a request to another
 * origin, and every test fails if one is seen.
 */
const leftTheMachine = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page, context }) => {
  // planning#353: the map loads from Google when the app opens, except on Data Saver. These visitors use Data Saver,
  // so no page here reaches Google on open; the route stubs could not be relied on under a worker (above). Set on
  // the context, so a second tab is one too. Data Saver is set for the page only, on purpose: the worker reads its
  // own navigator, so it still precaches the shell (it skips precaching on a real Data Saver), which these tests need.
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "connection", {
      configurable: true,
      value: { saveData: true },
    });
  });
  const seen: string[] = [];
  leftTheMachine.set(page, seen);
  workerMayControl(page);
  page.on("request", (request) => {
    if (!/^(http:\/\/127\.0\.0\.1:|data:|blob:|about:)/u.test(request.url()))
      seen.push(request.url());
  });
});
test.afterEach(({ page }) => {
  expect(leftTheMachine.get(page), "requests to other origins").toEqual([]);
});

const MAP_NAME = "Schematic map of MRT Line 6";
const CACHE_PREFIX = "metro-shell-";
const DIST = "apps/web/dist/client";

/**
 * Playwright's `setOffline` makes Firefox fail every navigation with NS_ERROR_OFFLINE before the worker can
 * answer it (Repo-verified: `page.reload()` and `page.goto()` both throw it with a controlled page). So the
 * tests that need that exact mechanism skip Firefox, and the static-server group below covers Firefox by
 * stopping the server instead: the same worker code path, a refused connection instead of an offline flag.
 */
const FIREFOX_OFFLINE =
  "Firefox: setOffline fails navigations with NS_ERROR_OFFLINE; see the static-server group";

const combo = (page: Page): Locator =>
  page.getByRole("combobox", { name: "Search a place or station" });

async function open(page: Page, base = ""): Promise<void> {
  await installMapsStub(page);
  await page.goto(`${base}/`);
  await screenReady(page);
  await mapReady(page);
  await expect(page.getByRole("application", { name: MAP_NAME, exact: true })).toBeVisible();
  await expect(combo(page)).toBeVisible();
}

/** Registration waits for load and idle: wait until a worker controls the page and its cache holds the page. */
async function shellReady(page: Page, versions = 1): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(
          async ({ prefix, count }) => {
            const registration = await navigator.serviceWorker.getRegistration();
            if (
              (registration?.active ?? null) === null ||
              navigator.serviceWorker.controller === null
            ) {
              return "no controller";
            }
            const names = (await caches.keys()).filter((name) => name.startsWith(prefix));
            if (names.length !== count) return `caches: ${names.length}`;
            const cache = await caches.open(names[0] ?? "");
            return (await cache.match("/")) === undefined ? "no page" : "ready";
          },
          { prefix: CACHE_PREFIX, count: versions },
        ),
      { timeout: 20_000 },
    )
    .toBe("ready");
}

const cacheNames = (page: Page): Promise<string[]> =>
  page.evaluate(
    async (prefix) => (await caches.keys()).filter((name) => name.startsWith(prefix)).toSorted(),
    CACHE_PREFIX,
  );

/** After the network is gone and the page reloaded: picker, map, fares, line list, notice and no outside request. */
async function offlineJourney(page: Page, reportsOffline: boolean): Promise<void> {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.reload();
  await screenReady(page);
  await mapReady(page);
  await expect(page.getByRole("application", { name: MAP_NAME, exact: true })).toBeVisible();
  await expect(combo(page)).toBeVisible();
  // Where only the server is gone (Firefox), the browser still reports a connection, and the field's first focus would
  // load the Maps script (planning#197): this page must ask no other origin, so the browser goes offline too, after
  // the reload (Firefox fails navigations offline). The result's mono font is fetched from the cache first.
  if (!reportsOffline) {
    await page.evaluate(async () => document.fonts.load('600 1em "JetBrains Mono"'));
    await page.context().setOffline(true);
  }
  // Picker, result with fares, and the highlight on the schematic map.
  // A whole station name, so Places is not asked (METRO-163: a partial name would ask Google).
  await combo(page).fill("Karwan Bazar");
  await combo(page).press("Enter");
  const result = page.getByRole("article");
  await expect(result.getByRole("heading", { level: 2, name: "Karwan Bazar" })).toBeFocused();
  await expect(result).toContainText("৳20");
  await expect(result).toContainText("৳80");
  await expect(page.locator("svg.map .map__pin--hl")).toHaveCount(1);
  // The line list: every station.
  // Two characters match no station and ask Google nothing (METRO-163: the rule is three).
  await combo(page).fill("zz");
  await page.getByRole("button", { name: "Browse all 16 stations" }).click();
  await expect(page.getByRole("listbox", { name: "Suggestions" }).getByRole("option")).toHaveCount(
    16,
  );
  await page.keyboard.press("Escape");
  // Place search says it is unavailable and station names still work in the same field. Only where the browser
  // itself reports being offline (a stopped server does not change `navigator.onLine`).
  if (reportsOffline) {
    await expect(page.locator(".notice[data-size='sm']")).toContainText(
      "Stations and fares still work",
    );
    await expect(combo(page)).toBeVisible();
  }
  // Nothing left the page for the API or Google: the page's own files came from the worker's cache.
  const origin = new URL(page.url()).origin;
  expect(requests.filter((url) => !url.startsWith(`${origin}/`))).toEqual([]);
  // With the browser's offline flag the telemetry beacon is skipped (METRO-106). A stopped server leaves the
  // flag untouched, so there the beacon may be attempted; nothing else of the API may be.
  const apiRequests = requests.filter((url) => url.startsWith(`${origin}/api/`));
  expect(
    reportsOffline ? apiRequests : apiRequests.filter((url) => !url.endsWith("/api/vitals")),
  ).toEqual([]);
}

test.describe("offline shell on the real server", () => {
  test("METRO-106 the first visit asks for no worker before load, and the worker comes after", async ({
    page,
    context,
    browserName,
  }) => {
    let loaded = false;
    const before: string[] = [];
    const after: string[] = [];
    page.on("load", () => {
      loaded = true;
    });
    // The worker script is requested by the browser for the context, not as a request of the page.
    context.on("request", (request) => {
      (loaded ? after : before).push(new URL(request.url()).pathname);
    });
    await open(page);
    expect(before).not.toContain("/sw.js");
    // Nor is the registration chunk fetched before load: the first visit downloads none of it.
    expect(before.filter((path) => /\/assets\/register-/u.test(path))).toEqual([]);
    await shellReady(page);
    expect(after.some((path) => /\/assets\/register-/u.test(path))).toBe(true);
    // Firefox does not report the worker script request to Playwright at all (Repo-verified: the list holds
    // only the page's own chunks), so this half of the check is Chromium and WebKit only.
    if (browserName !== "firefox") expect(after).toContain("/sw.js");
    // Control: the check can see requests at all.
    expect(before).toContain("/");
  });

  test("METRO-106 sw.js is served as a script that is checked on every update, with the app's CSP", async ({
    request,
  }) => {
    const response = await request.get("/sw.js");
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toMatch(/javascript/u);
    const cacheControl = response.headers()["cache-control"] ?? "";
    expect(cacheControl).not.toContain("immutable");
    expect(cacheControl).not.toMatch(/max-age=[1-9]/u);
    expect(response.headers()["content-security-policy"]).toContain("script-src 'self'");
    expect(response.headers()["x-content-type-options"]).toBe("nosniff");
    expect(await response.text()).toContain("metro-shell-");
    // The hashed files stay immutable; only the worker is exempt.
    const html = await (await request.get("/")).text();
    const script = /src="(\/assets\/[^"]+\.js)"/u.exec(html)?.[1] ?? "";
    expect((await request.get(script)).headers()["cache-control"]).toContain("immutable");
  });

  test("planning#335 no answer varies by Origin, as in production, so the install reuses the files the page downloaded", async ({
    request,
    baseURL,
  }) => {
    // A module script's request carries `Origin` and the worker's fetch does not: with `Vary: Origin` the install
    // fetched every hashed file again, and parallel installs queued on the one preview server past shellReady's wait.
    const html = await (await request.get("/")).text();
    const script = /src="(\/assets\/[^"]+\.js)"/u.exec(html)?.[1] ?? "";
    expect(script).not.toBe("");
    for (const path of ["/", script]) {
      const response = await request.get(path, { headers: { origin: baseURL ?? "" } });
      expect(response.status(), path).toBe(200);
      expect(response.headers()["vary"] ?? "", path).not.toMatch(/origin/iu);
      expect(response.headers()["access-control-allow-origin"], path).toBeUndefined();
    }
  });

  test("METRO-106 with the network off the app reloads from the cache and the picker, map, fares and line list work", async ({
    page,
    context,
    browserName,
  }) => {
    test.skip(browserName === "firefox", FIREFOX_OFFLINE);
    await open(page);
    await shellReady(page);
    await context.setOffline(true);
    await offlineJourney(page, true);
  });

  test("METRO-106 a deep link with a query string opens the cached shell offline and the query is never stored", async ({
    page,
    context,
    browserName,
  }) => {
    test.skip(browserName === "firefox", FIREFOX_OFFLINE);
    await open(page);
    await shellReady(page);
    await context.setOffline(true);
    await page.goto("/some/path?lat=23.7&q=secret");
    await expect(combo(page)).toBeVisible();
    const keys = await page.evaluate(async (prefix) => {
      const names = (await caches.keys()).filter((name) => name.startsWith(prefix));
      const found: string[] = [];
      for (const name of names) {
        for (const request of await (await caches.open(name)).keys()) found.push(request.url);
      }
      return found;
    }, CACHE_PREFIX);
    expect(keys.length).toBeGreaterThan(10);
    // The page declares /favicon.ico (METRO-123), so the offline page keeps it. Read from the cache, never fetched
    // from the page: Playwright aborts a page fetch of that URL whenever a route is active.
    expect(keys.map((key) => new URL(key).pathname)).toContain("/favicon.ico");
    expect(keys.filter((key) => new URL(key).search !== "" || new URL(key).hash !== "")).toEqual(
      [],
    );
    // A whole word: the station page `/station/bangladesh-secretariat` is in the shell (planning#305).
    expect(keys.filter((key) => /\bsecret\b|some\/path/u.test(key))).toEqual([]);
  });

  test("planning#305 offline, a station's own page opens from the cache with its own markup, never the home screen", async ({
    page,
    context,
    browserName,
  }) => {
    test.skip(browserName === "firefox", FIREFOX_OFFLINE);
    await open(page);
    await shellReady(page);
    await context.setOffline(true);
    await page.goto("/station/farmgate");
    // The painted page is the station's (ADR-0024 amendment): the home screen's heading never shows.
    await expect(page.locator("main h1")).toHaveText("Farmgate");
    await screenReady(page);
    await expect(page).toHaveTitle("Farmgate station · Metro Station Finder");
  });

  test("planning#356 offline, the Terms and privacy page opens from the cache with its own markup", async ({
    page,
    context,
    browserName,
  }) => {
    test.skip(browserName === "firefox", FIREFOX_OFFLINE);
    await open(page);
    await shellReady(page);
    await context.setOffline(true);
    await page.goto("/terms");
    await expect(page.locator("main h1")).toHaveText("Terms and privacy");
    await screenReady(page);
    await expect(page).toHaveTitle("Terms and privacy · Metro Station Finder");
  });

  test("planning#306 offline, a fare pair's link opens the cached /fare page, which draws the pair; no pair page is precached", async ({
    page,
    context,
    browserName,
  }) => {
    test.skip(browserName === "firefox", FIREFOX_OFFLINE);
    await open(page);
    await shellReady(page);
    const keys = await page.evaluate(async (prefix) => {
      const names = (await caches.keys()).filter((name) => name.startsWith(prefix));
      const all = await Promise.all(
        names.map(async (name) => (await (await caches.open(name)).keys()).map(({ url }) => url)),
      );
      return all.flat().map((url) => new URL(url).pathname);
    }, CACHE_PREFIX);
    expect(keys).toContain("/fare");
    expect(keys.filter((key) => key.startsWith("/fare/"))).toEqual([]);
    await context.setOffline(true);
    await page.goto("/fare/uttara-north/motijheel");
    // The painted page is the route's (pageKey), never the home screen; the app then draws the pair afresh.
    await expect(page.locator("main h1")).toHaveText("Route and fare");
    await screenReady(page);
    await expect(page.getByRole("button", { name: "From: Uttara North" })).toBeVisible();
    await expect(page.getByRole("button", { name: "To: Motijheel" })).toBeVisible();
    await expect(page.locator(".ticket")).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/fare/uttara-north/motijheel");
  });

  // WebKit logs the refused navigation to /robots.txt as a console error of its own; nothing else is allowed.
  test.describe("file paths offline", () => {
    test.use({
      allowedConsoleError: /Failed to load resource: WebKit encountered an internal error/u,
    });
    test("METRO-106 offline, a file path is not answered with the page: robots.txt fails, the precached manifest is its own file", async ({
      page,
      context,
      browserName,
    }) => {
      test.skip(browserName === "firefox", FIREFOX_OFFLINE);
      await open(page);
      await shellReady(page);
      await context.setOffline(true);
      // A precached file keeps its own type: the manifest, not the HTML shell.
      const manifest = await page.evaluate(async () => {
        const response = await fetch("/manifest.webmanifest");
        return [
          response.status,
          response.headers.get("content-type"),
          (await response.text()).slice(0, 1),
        ];
      });
      expect(manifest[0]).toBe(200);
      expect(String(manifest[1])).not.toContain("html");
      expect(manifest[2]).toBe("{");
      // The failing navigation runs in its own tab: a browser error page cannot be navigated away from at once.
      const probe = await context.newPage();
      workerMayControl(probe);
      let failed = false;
      try {
        await probe.goto("/robots.txt");
      } catch {
        failed = true;
      }
      await probe.close();
      expect(failed, "a navigation to /robots.txt offline must fail, not show the app").toBe(true);
      // And an app path still opens the page.
      await page.goto("/some/page");
      await expect(combo(page)).toBeVisible();
    });
  });

  test("METRO-106 the place-search helpers refuse a page the worker may control", async ({
    page,
  }) => {
    expect(() => placeSearch(page)).toThrow("must not be touched");
  });

  // The probes below post to the API and read an unknown API path: the 4xx answers are the point.
  test.describe("API probes", () => {
    test.use({
      allowedConsoleError: /Failed to load resource: the server responded with a status of 4\d\d/u,
    });
    test("METRO-106 the API and Google are never cached or answered by the worker", async ({
      page,
    }) => {
      await open(page);
      await shellReady(page);
      // Posts to the API and reads an unknown API path through the page. No Google request is provoked on
      // purpose: under a controlling worker WebKit does not apply Playwright route stubs to the page's
      // requests (Repo-verified: the real Maps script was fetched), so a test must never ask for one.
      const results = await page.evaluate(async () => {
        const api = await fetch("/api/vitals", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        });
        const apiGet = await fetch("/api/other");
        return [api.status, apiGet.status];
      });
      expect(results.every((status) => status >= 400)).toBe(true);
      const cached = await page.evaluate(async (prefix) => {
        const found: string[] = [];
        for (const name of (await caches.keys()).filter((key) => key.startsWith(prefix))) {
          for (const request of await (await caches.open(name)).keys()) found.push(request.url);
        }
        return found;
      }, CACHE_PREFIX);
      expect(cached.length).toBeGreaterThan(10);
      expect(cached.filter((url) => /\/api\/|google|gstatic/iu.test(url))).toEqual([]);
      // Every key is an own-origin path.
      const origin = new URL(page.url()).origin;
      expect(cached.filter((url) => !url.startsWith(`${origin}/`))).toEqual([]);
      // Control: the worker does answer own-origin shell files from the cache.
      const served = await page.evaluate(async () => {
        const response = await fetch("/theme-boot.js");
        return response.ok;
      });
      expect(served).toBe(true);
    });

    // METRO-125: where Chromium has the static routing API, an API request does not start the worker. The
    // web-vitals beacon sent on a person's first input used to reach a worker that was being stopped for a takeover
    // and restart it. The test stops the worker through the browser's own protocol, sends API requests, and reads the
    // worker's running status from the browser: a request that dispatched a fetch event would have started it first.
    test("METRO-125 in Chromium an API request leaves a stopped worker stopped, and a shell file starts it", async ({
      page,
      context,
      browserName,
    }) => {
      test.skip(
        browserName !== "chromium",
        "static routing is Chromium's; the others pass it through",
      );
      await open(page);
      await shellReady(page);
      const cdp = await context.newCDPSession(page);
      const running = new Map<string, string>();
      cdp.on("ServiceWorker.workerVersionUpdated", (event) => {
        for (const version of event.versions) running.set(version.versionId, version.runningStatus);
      });
      await cdp.send("ServiceWorker.enable");
      await expect.poll(() => running.size).toBeGreaterThan(0);
      expect(running.size, "exactly one worker version exists").toBe(1);
      const [versionId = ""] = [...running.keys()];
      expect(versionId).not.toBe("");
      await cdp.send("ServiceWorker.stopWorker", { versionId });
      await expect.poll(() => running.get(versionId)).toBe("stopped");
      // A beacon like the page's own, and a read: both are answered (4xx is fine) before the status is read.
      await page.evaluate(async () => {
        await fetch("/api/vitals", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        });
        await fetch("/api/other");
      });
      // A round trip on the same session: events reach a session in order, so any "running" event the requests
      // caused arrives before this answer, and re-enabling reports every version's current status.
      await cdp.send("ServiceWorker.enable");
      expect(running.size).toBe(1);
      expect(running.get(versionId)).toBe("stopped");
      // Control: a shell file does go through the worker, which starts it again, so "stopped" above was observable.
      await page.evaluate(async () => (await fetch("/theme-boot.js")).status);
      await expect.poll(() => running.get(versionId)).toBe("running");
    });
  });
});

/** A static server over `dist/client` whose files can be swapped for a second "deploy". */
interface Deploy {
  readonly files: Map<string, Buffer>;
  /** Paths answered with 404 (a file the new deploy no longer has). */
  readonly gone: Set<string>;
}

function readDist(): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  for (const entry of readdirSync(DIST, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const full = join(entry.parentPath, entry.name);
    const path = `/${full.slice(DIST.length + 1).replaceAll("\\", "/")}`;
    if (!path.startsWith("/.vite/")) files.set(path, readFileSync(full));
  }
  return files;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
  ".txt": "text/plain",
};

/** Same cache policy as production for the one file that matters here: the worker is never cached. */
/** `down` makes the server drop every connection: a network that is gone, for a browser whose offline flag cannot be used. */
interface Holder {
  current: Deploy;
  down: boolean;
}

function serve(deploy: Holder): Promise<{ server: Server; base: string }> {
  const server = createServer((request, response) => {
    if (deploy.down) {
      request.socket.destroy();
      return;
    }
    const path = new URL(request.url ?? "/", "http://x").pathname;
    const { files, gone } = deploy.current;
    const navigation = request.headers["sec-fetch-mode"] === "navigate";
    // A route's own page (planning#244): Cloudflare serves `/fare` from `fare.html` (html_handling, the default).
    const page = `${path}.html`;
    const key =
      path === "/"
        ? "/index.html"
        : files.has(page)
          ? page
          : navigation && !files.has(path)
            ? "/index.html"
            : path;
    const body = gone.has(path) ? undefined : files.get(key);
    // The web-vitals beacon: the real Worker answers it, this static server just takes it.
    if (request.method === "POST" && path === "/api/vitals") {
      response.writeHead(204).end();
      return;
    }
    // A 200 from the API, so "never cached" is tested with a response that a careless cache would keep.
    if (request.method === "GET" && path === "/api/ping") {
      response.writeHead(200, { "content-type": "text/plain" }).end("pong");
      return;
    }
    if (body === undefined) {
      response.writeHead(404, { "content-type": "text/plain" }).end("missing");
      return;
    }
    response
      .writeHead(200, {
        "content-type": TYPES[extname(key)] ?? "application/octet-stream",
        "cache-control": key === "/sw.js" ? "no-cache" : "public, max-age=0, must-revalidate",
      })
      .end(body);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      resolve({ server, base: `http://127.0.0.1:${port}` });
    });
  });
}

const V2_MARKER = "deploy-v2";

/**
 * The minifier writes the precache list either as an array of strings or, once it is long enough, as one
 * comma-joined string split at run time (planning#160 tipped it). `second` edits whichever form is built and fails
 * through this check if neither matched, so a deploy fixture never silently equals the first one.
 */
function edited(before: string, after: string, what: string): string {
  if (after === before) throw new Error(`second(): could not ${what} in sw.js`);
  return after;
}

/** A second deploy: new page marker, a new worker version, optionally without some of the v1 files. */
function second(
  first: Deploy,
  options: {
    gone?: string[];
    broken?: string[];
    /** The page marker and worker version of this deploy (default: the second one). */
    marker?: string;
    version?: string;
    /** A worker that ignores the page's skip-waiting message, so the takeover never happens. */
    inert?: boolean;
    /** The kill-switch build of the worker. */
    kill?: boolean;
  } = {},
): Deploy {
  const files = new Map(first.files);
  const html = (first.files.get("/index.html") ?? Buffer.alloc(0)).toString("utf8");
  files.set(
    "/index.html",
    Buffer.from(
      html.replace(
        "</head>",
        `<meta name="build" content="${options.marker ?? V2_MARKER}"></head>`,
      ),
    ),
  );
  const worker = (first.files.get("/sw.js") ?? Buffer.alloc(0)).toString("utf8");
  let next = worker.replace(
    /(version:\s*[`"'])([0-9a-f]{12})/u,
    `$1${options.version ?? "ffffffffffff"}`,
  );
  if (options.inert === true) next = next.replace("skip-waiting", "ignored-message");
  if (options.kill === true) next = next.replace("kill:!1", "kill:!0");
  for (const path of options.gone ?? []) {
    const escaped = path.replaceAll(".", "\\.");
    const asArray = next.replace(new RegExp(`[\`"']${escaped}[\`"'],?`, "u"), "");
    // The joined form: drop the entry wherever it stands in the list, first and last included.
    const asJoined = next.replace(
      /(precache:\s*)([`"'])([^`"']*)\2/u,
      (_match, head: string, quote: string, list: string) =>
        `${head}${quote}${list
          .split(",")
          .filter((entry) => entry !== path)
          .join(",")}${quote}`,
    );
    next = edited(next, asArray === next ? asJoined : asArray, `remove ${path}`);
  }
  for (const path of options.broken ?? [])
    next = edited(
      next,
      next.replace(/(precache:\s*)(\[|[`"'])/u, (_match, head: string, quote: string) =>
        quote === "[" ? `${head}[\`${path}\`,` : `${head}${quote}${path},`,
      ),
      `add ${path}`,
    );
  files.set("/sw.js", Buffer.from(next));
  return { files, gone: new Set(options.gone) };
}

const updateRegion = (page: Page): Locator =>
  page.locator(".toast-region").getByRole("status").filter({ hasText: "A new version is ready." });

/**
 * The page has finished its own loading: the idle web-vitals chunk is in and the network is quiet, so no request of
 * the page's own is still on its way when the test changes the deploy. Waits on observable state, never a sleep.
 * (The Chromium takeover race that once needed a settle step and a reading pause here was a request reaching the
 * old worker while it was stopped: the worker now leaves `/api/*` to the network, METRO-125, ADR-0024.)
 */
async function quiet(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(() =>
        performance.getEntriesByType("resource").some((entry) => /web-vitals-/u.test(entry.name)),
      ),
    )
    .toBe(true);
  await page.waitForLoadState("networkidle");
}

async function checkForUpdate(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    await registration?.update();
  });
}

async function versionMarker(page: Page): Promise<string | null> {
  return page.evaluate(
    () => document.querySelector('meta[name="build"]')?.getAttribute("content") ?? null,
  );
}

test.describe("update flow", () => {
  let deploy: Holder;
  let first: Deploy;
  let host: { server: Server; base: string };

  test.beforeEach(async () => {
    first = { files: readDist(), gone: new Set() };
    deploy = { current: first, down: false };
    host = await serve(deploy);
  });
  test.afterEach(async () => {
    host.server.closeAllConnections();
    await new Promise((resolve) => host.server.close(resolve));
  });

  /** The network goes away: the offline flag where the browser honours it for navigations, else the server. */
  async function goOffline(context: BrowserContext, browserName: string): Promise<void> {
    if (browserName === "firefox") deploy.down = true;
    else await context.setOffline(true);
  }

  async function installed(page: Page): Promise<string> {
    await open(page, host.base);
    await shellReady(page);
    // The page's registration code has run (it mounts the empty status region), so it listens for updates.
    await expect(page.locator(".toast-region [role=status]")).toHaveCount(1);
    await quiet(page);
    expect(await versionMarker(page)).toBeNull();
    const [name] = await cacheNames(page);
    return name ?? "";
  }

  test.describe("API answers", () => {
    // The fetch that fails with the network gone is logged by the browser as a failed resource, on purpose.
    test.use({ allowedConsoleError: /Failed to load resource/u });

    test("METRO-106 a 200 from /api/* is never cached and never answered from the cache with the network gone", async ({
      page,
      context,
      browserName,
    }) => {
      await installed(page);
      const online = await page.evaluate(async () => {
        const response = await fetch("/api/ping");
        return [response.status, await response.text()];
      });
      expect(online).toEqual([200, "pong"]);
      const keys = await page.evaluate(async (prefix) => {
        const found: string[] = [];
        for (const name of (await caches.keys()).filter((key) => key.startsWith(prefix))) {
          for (const request of await (await caches.open(name)).keys()) found.push(request.url);
        }
        return found;
      }, CACHE_PREFIX);
      expect(keys.length).toBeGreaterThan(10);
      expect(keys.filter((key) => key.includes("/api/"))).toEqual([]);
      await goOffline(context, browserName);
      const offline = await page.evaluate(() =>
        fetch("/api/ping").then(
          (response) => response.status,
          () => "network error",
        ),
      );
      expect(offline).toBe("network error");
    });
  });

  test("METRO-106 every browser: with the network gone the cached app reloads and the picker, map, fares and line list work", async ({
    page,
    context,
    browserName,
  }) => {
    await installed(page);
    await goOffline(context, browserName);
    await offlineJourney(page, browserName !== "firefox");
  });

  test("METRO-106 a new deploy waits behind a prompt; Reload by keyboard swaps it in, keeps the previous cache and still works offline", async ({
    page,
    context,
    browserName,
  }) => {
    const v1 = await installed(page);
    deploy.current = second(first);
    await checkForUpdate(page);
    // The new worker installed and waits; the page runs on the version it loaded, and its cache is untouched.
    await expect(updateRegion(page)).toBeVisible();
    expect(await versionMarker(page)).toBeNull();
    expect(await cacheNames(page)).toHaveLength(2);
    expect(await cacheNames(page)).toContain(v1);
    // The prompt is announced from a region that was mounted empty, and it passes axe.
    expect(
      await axeBuilder(page)
        .analyze()
        .then((results) => results.violations),
    ).toEqual([]);
    // Real keyboard: Tab reaches Reload then Dismiss, each with a visible focus ring, and Shift+Tab comes back.
    const focused = (): Promise<string> =>
      page.evaluate(
        () =>
          document.activeElement?.getAttribute("aria-label") ??
          document.activeElement?.textContent ??
          "",
      );
    // Start on the control just before the prompt in the tab order (the prompt is the last thing in the page),
    // so the walk does not pass the search field.
    await page.evaluate(() => {
      const controls = [
        ...document.querySelectorAll<HTMLElement>(
          "button, a[href], input, select, textarea, [tabindex]:not([tabindex='-1'])",
        ),
      ].filter((element) => element.getClientRects().length > 0);
      const at = controls.findIndex((element) => element.classList.contains("toast__action"));
      controls[at - 1]?.focus();
    });
    expect(
      await page.evaluate(() => document.activeElement?.closest(".toast-region") === null),
    ).toBe(true);
    await page.keyboard.press("Tab");
    const reached = await focused();
    expect(reached).toBe("Reload");
    const ring = await page.evaluate(() => {
      const style = getComputedStyle(document.activeElement ?? document.body);
      return {
        visible: document.activeElement?.matches(":focus-visible") === true,
        outline: style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0,
      };
    });
    expect(ring).toEqual({ visible: true, outline: true });
    await page.keyboard.press("Tab");
    expect(await focused()).toBe("Dismiss");
    await page.keyboard.press("Shift+Tab");
    expect(await focused()).toBe("Reload");
    await Promise.all([page.waitForEvent("load"), page.keyboard.press("Enter")]);
    await screenReady(page);
    await mapReady(page);
    await expect(page.getByRole("application", { name: MAP_NAME, exact: true })).toBeVisible();
    expect(await versionMarker(page)).toBe(V2_MARKER);
    await expect(updateRegion(page)).toHaveCount(0);
    // The previous version's cache is kept for tabs still running it; the new one is there.
    await expect.poll(() => cacheNames(page)).toHaveLength(2);
    expect(await cacheNames(page)).toContain(v1);
    // And the new version works with the network off.
    await goOffline(context, browserName);
    await page.reload();
    // planning#244: the cached `/` paints before React adopts it; the field responds only then.
    await screenReady(page);
    expect(await versionMarker(page)).toBe(V2_MARKER);
    // Firefox: only the server is gone, so the browser goes offline too before the field is focused (see
    // `offlineJourney`, planning#197).
    if (browserName === "firefox") {
      await page.evaluate(async () => document.fonts.load('600 1em "JetBrains Mono"'));
      await context.setOffline(true);
    }
    await combo(page).fill("motijheel");
    await combo(page).press("Enter");
    await expect(page.getByRole("article")).toContainText("Motijheel");
  });

  test("METRO-106 a second tab on the old version keeps its lazy files after the first tab applied the update, and is offered the reload", async ({
    page,
    context,
  }) => {
    test.slow(); // two tabs
    await installed(page);
    const other = await context.newPage();
    workerMayControl(other);
    await open(other, host.base);
    await expect(other.locator(".toast-region [role=status]")).toHaveCount(1);
    await quiet(other);
    const vitals = [...first.files.keys()].find((path) =>
      /^\/assets\/web-vitals-.*\.js$/u.test(path),
    );
    const removed = vitals ?? "";
    expect(removed).not.toBe("");
    deploy.current = second(first, { gone: [removed] });
    await checkForUpdate(page);
    await expect(updateRegion(page)).toBeVisible();
    await Promise.all([
      page.waitForEvent("load"),
      updateRegion(page).getByRole("button", { name: "Reload" }).click(),
    ]);
    expect(await versionMarker(page)).toBe(V2_MARKER);
    // The other tab still runs v1's page under the v2 worker. The network now answers 404 for a file only v1
    // has; the kept v1 cache answers it, so the tab's next lazy import does not fail.
    await expect(updateRegion(other)).toBeVisible();
    expect(await versionMarker(other)).toBeNull();
    const status = await other.evaluate(async (path) => (await fetch(path)).status, removed);
    expect(status).toBe(200);
    // Its prompt now only reloads: the update was applied by the other tab.
    await Promise.all([
      other.waitForEvent("load"),
      updateRegion(other).getByRole("button", { name: "Reload" }).click(),
    ]);
    expect(await versionMarker(other)).toBe(V2_MARKER);
    await other.close();
  });

  test("METRO-106 a worker that cannot take over: focus moves to Dismiss at once, the status says Updating, axe passes, and fixed failure words follow", async ({
    page,
  }) => {
    await installed(page);
    deploy.current = second(first, { inert: true });
    await checkForUpdate(page);
    await expect(updateRegion(page)).toBeVisible();
    await updateRegion(page).getByRole("button", { name: "Reload" }).focus();
    await page.keyboard.press("Enter");
    // During the window: focus is on a visible control, not on the page, and the polite status changed.
    await expect(page.locator(".toast-region")).toContainText("Updating…");
    expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe(
      "Dismiss",
    );
    expect(
      await axeBuilder(page)
        .analyze()
        .then((results) => results.violations),
    ).toEqual([]);
    await expect(page.locator(".toast-region")).toContainText(
      "The update could not be applied. Close the app and open it again.",
      { timeout: 10_000 },
    );
    expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe(
      "Dismiss",
    );
    expect(await versionMarker(page)).toBeNull();
  });

  test("METRO-106 the kill-switch build removes a live worker and its caches, and the page keeps working", async ({
    page,
    context,
  }) => {
    await installed(page);
    deploy.current = second(first, { kill: true, version: "dddddddddddd" });
    await checkForUpdate(page);
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const registrations = await navigator.serviceWorker.getRegistrations();
          const names = (await caches.keys()).filter((name) => name.startsWith("metro-shell-"));
          return `${registrations.length} registrations, ${names.length} caches`;
        }),
      )
      .toBe("0 registrations, 0 caches");
    // No reload is forced; the open page still works, and so does a fresh load with no worker. The pick is made
    // offline: the field's first focus online would load the Maps script (planning#197), and this page must not
    // ask another origin for anything. With no worker and no cache left, the result's mono font is fetched first.
    await page.evaluate(async () => document.fonts.load('600 1em "JetBrains Mono"'));
    await context.setOffline(true);
    await combo(page).fill("motijheel");
    await combo(page).press("Enter");
    await expect(page.getByRole("article")).toContainText("Motijheel");
    await context.setOffline(false);
    // A reload that interrupts a font download is logged by Firefox as an error: let the fonts finish first.
    await page.evaluate(async () => document.fonts.ready.then(() => true));
    await page.reload();
    await screenReady(page);
    await expect(combo(page)).toBeVisible();
  });

  test("METRO-106 Dismiss keeps the page on v1, returns focus to the panel, and leaves the new worker waiting for the next visit", async ({
    page,
    context,
  }) => {
    const v1 = await installed(page);
    deploy.current = second(first);
    await checkForUpdate(page);
    await expect(updateRegion(page)).toBeVisible();
    await updateRegion(page).getByRole("button", { name: "Dismiss" }).focus();
    // This Enter is the page's first input, so web-vitals reports LCP once the page is idle. Its beacon must be done
    // before the network goes away below: a keepalive request cut off in flight is logged as a failed resource
    // (hosted run 49893965110, mobile-chrome: the LCP beacon started 0.3 ms after the network went offline).
    const lcpSent = page.waitForEvent(
      "requestfinished",
      (request) =>
        new URL(request.url()).pathname === "/api/vitals" &&
        (request.postData() ?? "").includes('"name":"LCP"'),
    );
    await page.keyboard.press("Enter");
    await expect(updateRegion(page)).toHaveCount(0);
    await lcpSent;
    expect(await page.evaluate(() => document.activeElement?.className)).toContain("panel__scroll");
    expect(await versionMarker(page)).toBeNull();
    // Still v1 and still working: the picker answers from the page.
    // A whole station name, picked offline: a worker-controlled page must not ask Google (METRO-163), and the
    // field's first focus online would load the Maps script (planning#197). The result's mono font is loaded first.
    await page.evaluate(async () => document.fonts.load('600 1em "JetBrains Mono"'));
    await context.setOffline(true);
    await combo(page).fill("Uttara North");
    await combo(page).press("Enter");
    await expect(page.getByRole("article")).toContainText("Uttara");
    await context.setOffline(false);
    // Dismissing does not apply the update: the new worker still waits, behind the old one, and v1 keeps its cache.
    // That it takes over on the next visit, once no page uses v1, is the browser's own rule (ADR-0024).
    expect(await cacheNames(page)).toContain(v1);
    expect(await cacheNames(page)).toHaveLength(2);
    const states = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      return [registration?.waiting?.state ?? "none", registration?.active?.state ?? "none"];
    });
    expect(states).toEqual(["installed", "activated"]);
  });

  test("METRO-106 a file the new deploy removed is still served to the open v1 page from its cache", async ({
    page,
  }) => {
    await installed(page);
    const vitals = [...first.files.keys()].find((path) =>
      /^\/assets\/web-vitals-.*\.js$/u.test(path),
    );
    expect(vitals).toBeDefined();
    const removed = vitals ?? "";
    deploy.current = second(first, { gone: [removed] });
    await checkForUpdate(page);
    await expect(updateRegion(page)).toBeVisible();
    // The network now answers 404 for it; the old worker still holds it.
    const status = await page.evaluate(async (path) => (await fetch(path)).status, removed);
    expect(status).toBe(200);
  });

  test("METRO-106 a new worker that cannot install leaves v1 working, offers nothing, and keeps its cache", async ({
    page,
    context,
    browserName,
  }) => {
    const v1 = await installed(page);
    deploy.current = second(first, { broken: ["/assets/never-built.js"] });
    // Record the new worker's states from the page, so "it failed" is observed (redundant), not assumed.
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      const states: string[] = [];
      Reflect.set(window, "__states", states);
      registration?.addEventListener("updatefound", () => {
        states.push("updatefound");
        const worker = registration.installing;
        worker?.addEventListener("statechange", () => states.push(worker.state));
      });
    });
    await checkForUpdate(page);
    // The install fails (404 in the list): the new worker becomes redundant, never installed.
    await expect
      .poll(() => page.evaluate(() => String(Reflect.get(window, "__states"))))
      .toContain("redundant");
    expect(await page.evaluate(() => String(Reflect.get(window, "__states")))).not.toContain(
      "installed",
    );
    // Its half-filled cache is removed; v1 keeps its own.
    await expect.poll(() => cacheNames(page)).toEqual([v1]);
    await expect(updateRegion(page)).toHaveCount(0);
    await goOffline(context, browserName);
    await page.reload();
    await screenReady(page);
    expect(await versionMarker(page)).toBeNull();
    await expect(combo(page)).toBeVisible();
  });
});
