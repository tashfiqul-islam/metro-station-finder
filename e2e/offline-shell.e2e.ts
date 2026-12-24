import { readFileSync, readdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, join } from "node:path";

import type { BrowserContext, Locator, Page } from "@playwright/test";

import { expect, mapReady, screenReady, test } from "./fixtures";
import { installMapsStub, placeSearch, workerMayControl } from "./maps-stub";

/**
 * The offline app shell. The first group runs on the usual server (the Worker, its headers and the enforced CSP); the
 * update group runs on a small static server over the same files, so a second deploy can be swapped in.
 */
test.use({ serviceWorkers: "allow" });

/**
 * Route stubs do not apply in every browser to a page a worker controls (WebKit let the real Maps script through), so
 * no test here may cause a request to another origin, and each one fails if a request leaves the machine.
 */
const leftTheMachine = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page, context }) => {
  // The map loads from Google when the app opens, except on Data Saver, so these visitors use it. Set for the page
  // only: the worker reads its own navigator and still stores the shell, which these tests need.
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
 * With `setOffline` Firefox fails every navigation before the worker can answer it, so those tests skip Firefox. The
 * static-server group covers it by stopping the server instead.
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

/** Every URL in the shell caches. */
const cachedUrls = (page: Page): Promise<string[]> =>
  page.evaluate(async (prefix) => {
    const names = (await caches.keys()).filter((name) => name.startsWith(prefix));
    const all = await Promise.all(
      names.map(async (name) => (await (await caches.open(name)).keys()).map(({ url }) => url)),
    );
    return all.flat();
  }, CACHE_PREFIX);

/** With the network gone: reload, then the field, the map, the fares and the station list work with no outside request. */
async function offlineJourney(page: Page, reportsOffline: boolean): Promise<void> {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.reload();
  await screenReady(page);
  await mapReady(page);
  await expect(page.getByRole("application", { name: MAP_NAME, exact: true })).toBeVisible();
  await expect(combo(page)).toBeVisible();
  // Where only the server is gone (Firefox), the browser still reports a connection and the field's first focus would
  // load the Maps script, so the browser goes offline too, after the reload and after the result's mono font is loaded.
  if (!reportsOffline) {
    await page.evaluate(async () => document.fonts.load('600 1em "JetBrains Mono"'));
    await page.context().setOffline(true);
  }
  // A whole station name, so no place is asked for.
  await combo(page).fill("Karwan Bazar");
  await combo(page).press("Enter");
  const result = page.getByRole("article");
  await expect(result.getByRole("heading", { level: 2, name: "Karwan Bazar" })).toBeFocused();
  await expect(result).toContainText("৳20");
  await expect(result).toContainText("৳80");
  await expect(page.locator("svg.map .map__pin--hl")).toHaveCount(1);
  // Two characters match no station and are too few to ask for places.
  await combo(page).fill("zz");
  await page.getByRole("button", { name: "Browse all 16 stations" }).click();
  await expect(page.getByRole("listbox", { name: "Suggestions" }).getByRole("option")).toHaveCount(
    16,
  );
  await page.keyboard.press("Escape");
  // Only a browser that reports being offline says place search is unavailable.
  if (reportsOffline) {
    await expect(page.locator(".notice[data-size='sm']")).toContainText(
      "Stations and fares still work",
    );
    await expect(combo(page)).toBeVisible();
  }
  const origin = new URL(page.url()).origin;
  expect(requests.filter((url) => !url.startsWith(`${origin}/`))).toEqual([]);
  // Offline, the web-vitals beacon is skipped; with only the server stopped it may be tried.
  const apiRequests = requests.filter((url) => url.startsWith(`${origin}/api/`));
  expect(
    reportsOffline ? apiRequests : apiRequests.filter((url) => !url.endsWith("/api/vitals")),
  ).toEqual([]);
}

test.describe("offline shell on the real server", () => {
  test("The first visit asks for no worker before load, and the worker comes after", async ({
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
    // The browser requests the worker script for the context, not for the page.
    context.on("request", (request) => {
      (loaded ? after : before).push(new URL(request.url()).pathname);
    });
    await open(page);
    expect(before).not.toContain("/sw.js");
    expect(before.filter((path) => /\/assets\/register-/u.test(path))).toEqual([]);
    await shellReady(page);
    expect(after.some((path) => /\/assets\/register-/u.test(path))).toBe(true);
    // Firefox does not report the worker script's request to Playwright.
    if (browserName !== "firefox") expect(after).toContain("/sw.js");
    // Control: the check can see requests at all.
    expect(before).toContain("/");
  });

  test("The worker script is checked on every update and carries the app's security headers", async ({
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
    // The hashed files stay immutable.
    const html = await (await request.get("/")).text();
    const script = /src="(\/assets\/[^"]+\.js)"/u.exec(html)?.[1] ?? "";
    expect((await request.get(script)).headers()["cache-control"]).toContain("immutable");
  });

  test("No answer varies by Origin, so the worker's install reuses the files the page downloaded", async ({
    request,
    baseURL,
  }) => {
    // A module script's request carries `Origin` and the worker's does not, so `Vary: Origin` would fetch every hashed
    // file twice.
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

  test("Offline, the app works and every kind of address opens its own cached page, with no query stored", async ({
    page,
    context,
    browserName,
  }) => {
    test.skip(browserName === "firefox", FIREFOX_OFFLINE);
    await open(page);
    await shellReady(page);
    await context.setOffline(true);

    // Under the Worker's own headers and CSP, which the static server below does not send.
    await offlineJourney(page, true);

    // An unknown address opens the home page.
    await page.goto("/some/path?lat=23.7&q=secret");
    await expect(combo(page)).toBeVisible();
    const urls = (await cachedUrls(page)).map((url) => new URL(url));
    const paths = urls.map(({ pathname }) => pathname);
    expect(urls.length).toBeGreaterThan(10);
    expect(urls.filter(({ search, hash }) => search !== "" || hash !== "")).toEqual([]);
    // Whole words: the station page `/station/bangladesh-secretariat` is stored.
    expect(paths.filter((path) => /\bsecret\b|some\/path/u.test(path))).toEqual([]);
    // Read from the cache: Playwright aborts a page's own fetch of the favicon while a route is active.
    expect(paths).toContain("/favicon.ico");
    // The fare page is stored once, not once per pair.
    expect(paths).toContain("/fare");
    expect(paths.filter((path) => path.startsWith("/fare/"))).toEqual([]);

    // Each address is answered with its own page's markup, never the home screen's.
    const expectPainted = (path: string): Promise<void> =>
      expect(page.locator("#root")).toHaveAttribute("data-page", path);
    await page.goto("/station/farmgate");
    await expectPainted("/station/farmgate");
    await expect(page.locator("main h1")).toHaveText("Farmgate");
    await screenReady(page);
    await expect(page).toHaveTitle("Farmgate station · Metro Station Finder");

    await page.goto("/terms");
    await expectPainted("/terms");
    await expect(page.locator("main h1")).toHaveText("Terms and privacy");
    await screenReady(page);
    await expect(page).toHaveTitle("Terms and privacy · Metro Station Finder");

    await page.goto("/fare/uttara-north/motijheel");
    await expectPainted("/fare");
    await expect(page.locator("main h1")).toHaveText("Route and fare");
    await screenReady(page);
    await expect(page.getByRole("button", { name: "From: Uttara North" })).toBeVisible();
    await expect(page.getByRole("button", { name: "To: Motijheel" })).toBeVisible();
    await expect(page.locator(".ticket")).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/fare/uttara-north/motijheel");
  });

  // WebKit logs the refused navigation to /robots.txt as a console error of its own.
  test.describe("file paths offline", () => {
    test.use({
      allowedConsoleError: /Failed to load resource: WebKit encountered an internal error/u,
    });
    test("Offline, a file path is never answered with the app's page", async ({
      page,
      context,
      browserName,
    }) => {
      test.skip(browserName === "firefox", FIREFOX_OFFLINE);
      await open(page);
      await shellReady(page);
      await context.setOffline(true);
      // A stored file keeps its own type.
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

  test("The place-search helpers refuse a page the worker may control", async ({ page }) => {
    expect(() => placeSearch(page)).toThrow("must not be touched");
  });

  // The probes post to the API and read an unknown API path: the 4xx answers are the point.
  test.describe("API probes", () => {
    test.use({
      allowedConsoleError: /Failed to load resource: the server responded with a status of 4\d\d/u,
    });
    // Chromium's static routing keeps API requests away from the worker: a web-vitals beacon once restarted a worker
    // that was being stopped for an update.
    test("In Chromium an API request leaves a stopped worker stopped, and a shell file starts it", async ({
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
      // Both are answered (4xx is fine) before the status is read.
      await page.evaluate(async () => {
        await fetch("/api/vitals", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        });
        await fetch("/api/other");
      });
      // Events reach a session in order, so any "running" event the requests caused arrives before this answer.
      await cdp.send("ServiceWorker.enable");
      expect(running.size).toBe(1);
      expect(running.get(versionId)).toBe("stopped");
      // A shell file does go through the worker, so "stopped" above was observable.
      await page.evaluate(async () => (await fetch("/theme-boot.js")).status);
      await expect.poll(() => running.get(versionId)).toBe("running");
    });
  });
});

/** The files of one deploy. */
interface Deploy {
  readonly files: Map<string, Buffer>;
  /** Paths answered with 404: files this deploy no longer has. */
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

/** `down` drops every connection: the network is gone, for a browser whose offline flag cannot be used. */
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
    // As Cloudflare does, `/fare` is served from `fare.html`.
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
    // The real Worker answers the web-vitals beacon; this server just takes it.
    if (request.method === "POST" && path === "/api/vitals") {
      response.writeHead(204).end();
      return;
    }
    // A 200 from the API, which a careless cache would keep.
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

/** The minifier writes the precache list as an array or as one joined string; this fails when an edit matched neither. */
function edited(before: string, after: string, what: string): string {
  if (after === before) throw new Error(`second(): could not ${what} in sw.js`);
  return after;
}

/** A second deploy: a new page marker and worker version, with the changes in `options`. */
function second(
  first: Deploy,
  options: {
    gone?: string[];
    broken?: string[];
    /** The page marker and worker version of this deploy (default: the second one). */
    marker?: string;
    version?: string;
    /** A worker that ignores the page's skip-waiting message, so it never takes over. */
    inert?: boolean;
    /** The build that removes the worker and its caches. */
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

/** Waits until the page has finished its own loading, so no request of its own is in flight when the deploy changes. */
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

  /** The network goes away: the offline flag where navigations honour it, else the server. */
  async function goOffline(context: BrowserContext, browserName: string): Promise<void> {
    if (browserName === "firefox") deploy.down = true;
    else await context.setOffline(true);
  }

  async function installed(page: Page): Promise<string> {
    await open(page, host.base);
    await shellReady(page);
    // The empty status region shows that the page listens for updates.
    await expect(page.locator(".toast-region [role=status]")).toHaveCount(1);
    await quiet(page);
    expect(await versionMarker(page)).toBeNull();
    const [name] = await cacheNames(page);
    return name ?? "";
  }

  test.describe("API answers", () => {
    // The browser logs the fetch that fails with the network gone.
    test.use({ allowedConsoleError: /Failed to load resource/u });

    test("A good API answer is never cached, nothing of another origin is, and a shell file is served", async ({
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
      const urls = await cachedUrls(page);
      expect(urls.length).toBeGreaterThan(10);
      expect(urls.filter((url) => /\/api\/|google|gstatic/iu.test(url))).toEqual([]);
      expect(urls.filter((url) => !url.startsWith(`${host.base}/`))).toEqual([]);
      await goOffline(context, browserName);
      expect(await page.evaluate(async () => (await fetch("/theme-boot.js")).ok)).toBe(true);
      const offline = await page.evaluate(() =>
        fetch("/api/ping").then(
          (response) => response.status,
          () => "network error",
        ),
      );
      expect(offline).toBe("network error");
    });
  });

  test("With the network gone the app reloads and the field, map, fares and station list work", async ({
    page,
    context,
    browserName,
  }) => {
    await installed(page);
    await goOffline(context, browserName);
    await offlineJourney(page, browserName !== "firefox");
  });

  test("A new deploy waits behind a prompt, and Reload by keyboard swaps it in and works offline", async ({
    page,
    context,
    browserName,
  }) => {
    const v1 = await installed(page);
    deploy.current = second(first);
    await checkForUpdate(page);
    // The new worker waits; the page runs on the version it loaded, and its cache is untouched.
    await expect(updateRegion(page)).toBeVisible();
    expect(await versionMarker(page)).toBeNull();
    expect(await cacheNames(page)).toHaveLength(2);
    expect(await cacheNames(page)).toContain(v1);
    // Tab reaches Reload then Dismiss, each with a visible focus ring, and Shift+Tab comes back.
    const focused = (): Promise<string> =>
      page.evaluate(
        () =>
          document.activeElement?.getAttribute("aria-label") ??
          document.activeElement?.textContent ??
          "",
      );
    // Start on the control just before the prompt, so the walk does not pass the search field.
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
    // The previous version's cache is kept for tabs still running it.
    await expect.poll(() => cacheNames(page)).toHaveLength(2);
    expect(await cacheNames(page)).toContain(v1);
    await goOffline(context, browserName);
    await page.reload();
    // The cached page paints before React adopts it; the field responds only then.
    await screenReady(page);
    expect(await versionMarker(page)).toBe(V2_MARKER);
    // Firefox: only the server is gone (see `offlineJourney`).
    if (browserName === "firefox") {
      await page.evaluate(async () => document.fonts.load('600 1em "JetBrains Mono"'));
      await context.setOffline(true);
    }
    await combo(page).fill("motijheel");
    await combo(page).press("Enter");
    await expect(page.getByRole("article")).toContainText("Motijheel");
  });

  test("A second tab on the old version keeps its lazy files after the first tab updated, and is offered the reload", async ({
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
    // The network now answers 404 for a file only the old version has. The old worker still serves it.
    const fetched = (tab: Page): Promise<number> =>
      tab.evaluate(async (path) => (await fetch(path)).status, removed);
    expect(await fetched(page)).toBe(200);
    await Promise.all([
      page.waitForEvent("load"),
      updateRegion(page).getByRole("button", { name: "Reload" }).click(),
    ]);
    expect(await versionMarker(page)).toBe(V2_MARKER);
    // The other tab runs the old page under the new worker, which serves the file from the kept cache.
    await expect(updateRegion(other)).toBeVisible();
    expect(await versionMarker(other)).toBeNull();
    expect(await fetched(other)).toBe(200);
    // Its prompt now only reloads: the other tab applied the update.
    await Promise.all([
      other.waitForEvent("load"),
      updateRegion(other).getByRole("button", { name: "Reload" }).click(),
    ]);
    expect(await versionMarker(other)).toBe(V2_MARKER);
    await other.close();
  });

  test("When a new worker cannot take over, the prompt says so and focus stays on Dismiss", async ({
    page,
  }) => {
    await installed(page);
    deploy.current = second(first, { inert: true });
    await checkForUpdate(page);
    await expect(updateRegion(page)).toBeVisible();
    await updateRegion(page).getByRole("button", { name: "Reload" }).focus();
    await page.keyboard.press("Enter");
    // Meanwhile focus is on a visible control, and the polite status says what is happening.
    await expect(page.locator(".toast-region")).toContainText("Updating…");
    expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe(
      "Dismiss",
    );
    await expect(page.locator(".toast-region")).toContainText(
      "The update could not be applied. Close the app and open it again.",
      { timeout: 10_000 },
    );
    expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe(
      "Dismiss",
    );
    expect(await versionMarker(page)).toBeNull();
  });

  test("The kill-switch build removes a live worker and its caches, and the page keeps working", async ({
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
    // The open page still works, and so does a fresh load with no worker. The pick is made offline, since the field's
    // first focus online would load the Maps script; the result's mono font is loaded first.
    await page.evaluate(async () => document.fonts.load('600 1em "JetBrains Mono"'));
    await context.setOffline(true);
    await combo(page).fill("motijheel");
    await combo(page).press("Enter");
    await expect(page.getByRole("article")).toContainText("Motijheel");
    await context.setOffline(false);
    // Firefox logs a reload that interrupts a font download as an error.
    await page.evaluate(async () => document.fonts.ready.then(() => true));
    await page.reload();
    await screenReady(page);
    await expect(combo(page)).toBeVisible();
  });

  test("Dismiss keeps the page on its version, returns focus to the panel and leaves the new worker waiting", async ({
    page,
    context,
  }) => {
    const v1 = await installed(page);
    deploy.current = second(first);
    await checkForUpdate(page);
    await expect(updateRegion(page)).toBeVisible();
    await updateRegion(page).getByRole("button", { name: "Dismiss" }).focus();
    // This Enter is the page's first input, so web-vitals reports LCP once the page is idle. That beacon must finish
    // before the network goes away: one cut off in flight is logged as a failed resource.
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
    // Picked offline, since the field's first focus online would load the Maps script; the mono font is loaded first.
    await page.evaluate(async () => document.fonts.load('600 1em "JetBrains Mono"'));
    await context.setOffline(true);
    await combo(page).fill("Uttara North");
    await combo(page).press("Enter");
    await expect(page.getByRole("article")).toContainText("Uttara");
    await context.setOffline(false);
    // Dismissing does not apply the update: the new worker still waits behind the old one, which keeps its cache.
    expect(await cacheNames(page)).toContain(v1);
    expect(await cacheNames(page)).toHaveLength(2);
    const states = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      return [registration?.waiting?.state ?? "none", registration?.active?.state ?? "none"];
    });
    expect(states).toEqual(["installed", "activated"]);
  });

  test("A new worker that cannot install leaves the old version working and offers nothing", async ({
    page,
    context,
    browserName,
  }) => {
    const v1 = await installed(page);
    deploy.current = second(first, { broken: ["/assets/never-built.js"] });
    // The new worker's states are recorded, so its failure is observed and not assumed.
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
    // A file in its list answers 404, so the new worker is dropped without being installed.
    await expect
      .poll(() => page.evaluate(() => String(Reflect.get(window, "__states"))))
      .toContain("redundant");
    expect(await page.evaluate(() => String(Reflect.get(window, "__states")))).not.toContain(
      "installed",
    );
    // Its half-filled cache is removed.
    await expect.poll(() => cacheNames(page)).toEqual([v1]);
    await expect(updateRegion(page)).toHaveCount(0);
    await goOffline(context, browserName);
    await page.reload();
    await screenReady(page);
    expect(await versionMarker(page)).toBeNull();
    await expect(combo(page)).toBeVisible();
  });
});
