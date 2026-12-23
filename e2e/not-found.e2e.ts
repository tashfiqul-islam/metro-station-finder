import type { Page } from "@playwright/test";

import { consoleProblems, emulateMedia, expect, mediaMatches, test } from "./fixtures";
import { expectTabReachesEveryControl, linksAreTabbable } from "./keyboard";

/**
 * planning#324: an unknown page path answers 404 with the owner's 404 page (ADR-0040), in both themes and with reduced
 * motion, axe clean (the fixture scans every page a test leaves open). The page loads none of the app.
 */

const HEADING = "This stop isn’t on the line.";
const MISSING = "/no/such/page";

/** Opens a missing page and checks the answer is the 404 page with its status. */
async function openMissing(page: Page, path = MISSING): Promise<void> {
  const response = await page.goto(path);
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: HEADING, exact: true })).toBeVisible();
  await expect(page).toHaveTitle("Page not found");
}

/** A stand-in for the app's home page, so "Go back" can be followed without loading the app. */
async function stubHome(page: Page): Promise<void> {
  await page.context().route(
    (url) => url.pathname === "/",
    (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><html lang=en><title>Home</title><main><h1>Home</h1></main></html>",
      }),
  );
}

const background = (page: Page) =>
  page.evaluate(
    () => getComputedStyle(document.querySelector(".page") ?? document.body).backgroundColor,
  );

for (const width of [390, 1280]) {
  for (const scheme of ["light", "dark"] as const) {
    test(`planning#324 an unknown path is a 404 with the 404 page at ${width} px, ${scheme}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      await emulateMedia(page, { colorScheme: scheme });
      await openMissing(page);
      expect(await mediaMatches(page, `(prefers-color-scheme: ${scheme})`)).toBe(true);
      // System theme: the OS decides, with the app's tokens (--color-bg).
      expect(await background(page)).toBe(
        scheme === "dark" ? "rgb(6, 10, 10)" : "rgb(242, 246, 246)",
      );
      await expect(page.getByRole("img", { name: /A metro line on a tilted map/u })).toBeVisible();
      await expect(page.getByText("Error 404 · Page not found")).toBeVisible();
      const narrow = width < 880;
      await expect(page.locator("#scene")).toHaveAttribute(
        "viewBox",
        narrow ? "960 250 460 520" : "0 0 1600 1000",
      );
      await expect(page.getByText("Nearest station", { exact: true })).toBeVisible({
        visible: !narrow,
      });
      await expect(page.getByRole("link", { name: "Metro Station Finder, home" })).toHaveAttribute(
        "href",
        "/",
      );
      await expect(page.getByRole("link", { name: "Find your nearest station" })).toHaveAttribute(
        "href",
        "/",
      );
      await expect(page.getByRole("link", { name: "Tell us it’s broken" })).toHaveAttribute(
        "href",
        "https://github.com/tashfiqul-islam/metro-station-finder/issues",
      );
      // Go back, and the Home link, "Find your nearest station" and the issues link where links are tabbable (Safari
      // leaves links out of the Tab order by default), each with a visible focus ring.
      const links = (await linksAreTabbable(page)) ? 3 : 0;
      await expectTabReachesEveryControl(page, { expected: 1 + links });
    });
  }
}

test("planning#324 the theme saved in the app's settings wins over the OS on the 404 page", async ({
  page,
}) => {
  await emulateMedia(page, { colorScheme: "light" });
  await page.addInitScript(() => localStorage.setItem("msf:v1:theme", "dark"));
  await openMissing(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await background(page)).toBe("rgb(6, 10, 10)");
});

test("planning#324 reduced motion stops the bob, the ping and the walk", async ({ page }) => {
  await emulateMedia(page, { reducedMotion: "reduce" });
  await openMissing(page);
  expect(await mediaMatches(page, "(prefers-reduced-motion: reduce)")).toBe(true);
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  await expect(page.locator(".ping")).toHaveCSS("opacity", "0");
});

test("planning#324 the scene moves while motion is allowed", async ({ page }) => {
  await emulateMedia(page, { reducedMotion: "no-preference" });
  await openMissing(page);
  const names = await page.evaluate(() =>
    document
      .getAnimations()
      .map((animation) => (animation instanceof CSSAnimation ? animation.animationName : "")),
  );
  expect(names.toSorted()).toEqual(["bob", "march", "ping"]);
});

test("planning#324 Go back returns to the previous page", async ({ page }) => {
  await openMissing(page, "/first/missing");
  await openMissing(page);
  await page.getByRole("button", { name: "Go back" }).click();
  await expect(page).toHaveURL(/\/first\/missing$/u);
  await expect(page.getByRole("heading", { level: 1, name: HEADING })).toBeVisible();
});

test("planning#324 Go back goes home when the 404 page is the first page of the tab", async ({
  page,
}) => {
  await stubHome(page);
  await openMissing(page);
  // A test page keeps its first about:blank entry; a window opened at the address has none, as a new tab has none.
  const [tab] = await Promise.all([
    page.waitForEvent("popup"),
    page.evaluate(() => void window.open("/no/such/tab")),
  ]);
  await expect(tab.getByRole("heading", { level: 1, name: HEADING })).toBeVisible();
  expect(await tab.evaluate(() => history.length)).toBe(1);
  // The button's handler comes from the classic script at the end of the body: the popup has no `goto` to wait for it.
  await tab.waitForLoadState("load");
  await tab.getByRole("button", { name: "Go back" }).click();
  await expect(tab).toHaveURL(/\/$/u);
  await expect(tab.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
});

test("planning#324 the 404 page loads nothing of the app and nothing from another origin", async ({
  page,
}) => {
  const requests: URL[] = [];
  page.on("request", (request) => requests.push(new URL(request.url())));
  await openMissing(page);
  await page.waitForLoadState("load");
  const code = requests
    .map(({ pathname }) => pathname)
    .filter((path) => /\.(?:js|css)$/u.test(path))
    // A built file's name without its 8-character content hash.
    .map((path) => path.replace(/^(\/assets\/.+)-[\w-]{8}\.(js|css)$/u, "$1.$2"));
  expect(code.toSorted()).toEqual([
    "/assets/not-found.css",
    "/assets/not-found.js",
    "/theme-boot.js",
  ]);
  const origin = new URL(page.url()).origin;
  expect(requests.filter((url) => url.origin !== origin)).toEqual([]);
});

const NOT_FOUND = "Failed to load resource: the server responded with a status of 404 (Not Found)";

test("planning#324 the fixture allows one 404 line per 404 document, for that document's URL only", () => {
  const page = "http://127.0.0.1/no/such/page";
  const line = (url?: string) => ({
    type: "error",
    text: NOT_FOUND,
    ...(url === undefined ? {} : { url }),
  });
  expect(consoleProblems([line(page)], null, [page])).toEqual([]);
  // A missing subresource, a second line for the same load, or a line naming no URL still fails.
  expect(consoleProblems([line("http://127.0.0.1/assets/missing.woff2")], null, [page])).toEqual([
    `console.error: ${NOT_FOUND}`,
  ]);
  expect(consoleProblems([line(page), line(page)], null, [page])).toEqual([
    `console.error: ${NOT_FOUND}`,
  ]);
  expect(consoleProblems([line()], null, [page])).toEqual([`console.error: ${NOT_FOUND}`]);
  expect(consoleProblems([line(page)], null, [])).toEqual([`console.error: ${NOT_FOUND}`]);
});

// The same rule on the browser's own lines: the 404 page's own load is allowed, a missing image on it is not. This test
// provokes the image's line on purpose and checks it itself, so here alone the fixture lets 404 lines pass.
test.describe("the 404 allowance on a real page", () => {
  test.use({
    allowedConsoleError:
      /^Failed to load resource: the server responded with a status of 404 \(Not Found\)$/u,
  });

  test("planning#324 a missing subresource on the 404 page is still a console problem", async ({
    page,
    browserName,
  }) => {
    const entries: { type: string; text: string; url: string }[] = [];
    page.on("console", (message) =>
      entries.push({ type: message.type(), text: message.text(), url: message.location().url }),
    );
    await openMissing(page);
    const documentUrl = page.url();
    const missing = new URL("/missing.png", documentUrl).href;
    // Firefox logs no console line for a failed load (below), so only the other engines wait for one.
    const logged =
      browserName === "firefox"
        ? null
        : page.waitForEvent("console", {
            predicate: (message) => message.location().url === missing,
          });
    // Resolves once the image has failed to load.
    const failed = page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const image = document.createElement("img");
          image.alt = "";
          image.addEventListener("error", () => resolve(), { once: true });
          image.src = "/missing.png";
          document.body.append(image);
        }),
    );
    if (browserName === "firefox") {
      // Firefox logs no console line for a failed load, the 404 page's own or the image's, so there is nothing to
      // allow and nothing that could hide: the fixture sees no 404 line at all there.
      await failed;
      expect(entries.filter(({ text }) => text.includes("404"))).toEqual([]);
      return;
    }
    await Promise.all([failed, logged]);
    expect(consoleProblems(entries, null, [documentUrl])).toEqual([`console.error: ${NOT_FOUND}`]);
  });
});

test("planning#324 the API, the station and fare subtrees and the legacy station link keep their answers", async ({
  request,
}) => {
  const api = await request.get("/api/no-such-route");
  expect(api.status()).toBe(404);
  expect(await api.json()).toEqual({ error: { code: "not_found", message: "No such API route" } });
  // A station the line lacks and a fare pair with an unknown end: the app's page of that route, which answers them.
  for (const [path, page] of [
    ["/station/nowhere", "/station"],
    ["/fare/nowhere/motijheel", "/fare"],
  ] as const) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(404);
    expect(await response.text(), path).toContain(`<div id="root" data-page="${page}">`);
  }
  // Every real page is unchanged.
  for (const path of [
    "/",
    "/fare",
    "/line",
    "/settings",
    "/station",
    "/terms",
    "/station/farmgate",
    "/station?station=farmgate",
  ]) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(200);
    expect(await response.text(), path).not.toContain(HEADING);
  }
});

for (const path of ["/fare/uttara-north/motijheel/extra", "/station/farmgate/extra/more"]) {
  test(`planning#335 ${path}, deeper than any page, is the 404 page and stays it`, async ({
    page,
  }) => {
    const headers = page.waitForResponse((response) => new URL(response.url()).pathname === path);
    await openMissing(page, path);
    // The Worker answers these paths: the page keeps the static pages' headers (`_headers`).
    const answer = (await headers).headers();
    expect(answer["content-security-policy"]).toContain("script-src 'self'");
    expect(answer["x-content-type-options"]).toBe("nosniff");
    expect(answer["cache-control"]).not.toContain("immutable");
    // Not the route's page: none of the app is there to draw another screen after load.
    await page.waitForLoadState("load");
    await expect(page.locator("#root")).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1, name: HEADING, exact: true })).toBeVisible();
    expect(new URL(page.url()).pathname).toBe(path);
  });
}
