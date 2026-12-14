import type { Page } from "@playwright/test";

import { consoleProblems, expect, test } from "./fixtures";
import { installMapsStub } from "./maps-stub";

const shared = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "geolocation=(self)",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "cross-origin-opener-policy": "same-origin",
};

/** Console messages that name a Content Security Policy, with the level the browser logged them at. */
function collect(page: Page): { level: string; text: string }[] {
  const violations: { level: string; text: string }[] = [];
  page.on("console", (message) => {
    const text = message.text();
    if (text.includes("Content Security Policy")) violations.push({ level: message.type(), text });
  });
  return violations;
}

async function injectBlockedImage(page: Page): Promise<void> {
  await page.evaluate(() => {
    const image = document.createElement("img");
    image.alt = "";
    // A different origin from the app (127.0.0.1), so `img-src 'self'` blocks it.
    image.src = `http://localhost:${location.port}/csp-control.png`;
    document.body.append(image);
  });
}

test.describe("security headers and caching (METRO-31)", () => {
  for (const path of ["/", "/deep/link", "/api/unknown"]) {
    test(`METRO-31 ${path} carries the security headers`, async ({ request }) => {
      const headers = (await request.get(path)).headers();
      expect(headers).toMatchObject(shared);
      // An enforced CSP guards pages (METRO-88); the JSON API has none. No Report-Only policy anywhere, and HSTS never has `preload`.
      expect(headers["content-security-policy"] !== undefined).toBe(!path.startsWith("/api/"));
      expect(headers["content-security-policy-report-only"]).toBeUndefined();
      expect(headers["strict-transport-security"]).not.toContain("preload");
    });
  }

  test("planning#196 the served CSP allows inline styles and the Google font hosts, nothing broader", async ({
    request,
  }) => {
    const policy = (await request.get("/")).headers()["content-security-policy"] ?? "";
    const sources = (name: string): string[] | undefined =>
      policy
        .split(";")
        .map((part) => part.trim().split(/\s+/u))
        .find(([directive]) => directive === name)
        ?.slice(1);
    // No hash or nonce: a browser ignores `'unsafe-inline'` while one is in the same directive (ADR-0011, 2026-11-17).
    expect(sources("style-src")).toEqual([
      "'self'",
      "https://fonts.googleapis.com",
      "'unsafe-inline'",
    ]);
    expect(sources("script-src")).toEqual([
      "'self'",
      "https://maps.googleapis.com",
      "https://maps.gstatic.com",
    ]);
    expect(sources("font-src")).toEqual(["'self'", "https://fonts.gstatic.com"]);
    for (const banned of ["'unsafe-eval'", "'unsafe-hashes'", "'strict-dynamic'", "blob:", "*"]) {
      expect(policy.split(/[\s;]+/u)).not.toContain(banned);
    }
    // `'unsafe-inline'` only in style-src, in no other directive (planning#196).
    const inline = policy
      .split(";")
      .map((part) => part.trim())
      .filter((part) => part.split(/\s+/u).includes("'unsafe-inline'"))
      .map((part) => part.split(/\s+/u)[0]);
    expect(inline).toEqual(["style-src"]);
    expect(policy).not.toMatch(/'(?:sha256|sha384|sha512|nonce)-/u);
  });

  test("METRO-31 the hashed asset is immutable; / and /index.html are not", async ({ request }) => {
    const html = await (await request.get("/")).text();
    const asset = /(?:src|href)="(\/assets\/[^"]+)"/u.exec(html)?.[1];
    expect(asset, "hashed /assets/ URL in index.html").toBeDefined();
    const response = await request.get(asset ?? "");
    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toContain("immutable");
    expect(response.headers()).toMatchObject(shared);
    for (const path of ["/", "/index.html"]) {
      expect((await request.get(path)).headers()["cache-control"] ?? "").not.toContain("immutable");
    }
  });

  test("METRO-31 a missing /assets/ file is never served as immutable", async ({ request }) => {
    for (const path of ["/assets/does-not-exist.js", "/assets/nested/missing.css"]) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(404);
      expect(response.headers(), path).toMatchObject({ ...shared, "cache-control": "no-store" });
      expect(response.headers()["cache-control"] ?? "", path).not.toContain("immutable");
    }
  });

  // The CSP is enforced (METRO-88, ADR-0011 amendment). Chromium logs an enforced violation as a console
  // "error", which the shared fixture already fails on; the tests below prove that instead of assuming it.
  // Firefox and WebKit word the message differently, so the message text is checked on Chromium only.
  const BLOCKED_IMAGE = /violates the following Content Security Policy directive/u;

  test.describe("CSP console errors", () => {
    test.use({ allowedConsoleError: BLOCKED_IMAGE });

    test("METRO-88 positive control: a blocked image is logged at error level", async ({
      page,
      browserName,
    }) => {
      test.skip(browserName !== "chromium", "console wording is verified on Chromium only");
      const violations = collect(page);
      await installMapsStub(page);
      await page.goto("/");
      await expect(
        page.getByRole("heading", { level: 1, name: "Nearest Metro station" }),
      ).toBeVisible();
      await injectBlockedImage(page);
      await expect.poll(() => violations.length).toBeGreaterThan(0);
      expect(violations[0]?.level).toBe("error");
      expect(violations[0]?.text).toMatch(BLOCKED_IMAGE);
      expect(violations[0]?.text).not.toContain("report-only");
    });

    test("METRO-31 the app itself produces no CSP violation", async ({ page }) => {
      const violations = collect(page);
      await installMapsStub(page);
      await page.goto("/");
      await expect(
        page.getByRole("heading", { level: 1, name: "Nearest Metro station" }),
      ).toBeVisible();
      // A lazy chunk's <link> is in the DOM before its sheet loads (planning#183: 4 links, 3 sheets once on hosted CI):
      // wait for each pending one to load or fail. A link that failed earlier has no sheet and fires nothing more, so
      // the wait ends after 2 s at most; the exact count below then reports the real numbers.
      await page.evaluate(() =>
        Promise.race([
          Promise.all(
            [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')]
              .filter((link) => link.sheet === null)
              .map(
                (link) =>
                  new Promise((resolve) => {
                    link.addEventListener("load", resolve, { once: true });
                    link.addEventListener("error", resolve, { once: true });
                  }),
              ),
          ),
          new Promise((resolve) => setTimeout(resolve, 2000)),
        ]),
      );
      expect(violations).toEqual([]);
      const styling = await page.evaluate(() => ({
        stylesheets: document.styleSheets.length,
        linked: document.querySelectorAll('link[rel="stylesheet"]').length,
        foreign: [...document.styleSheets].filter(
          (sheet) => sheet.href !== null && new URL(sheet.href).origin !== location.origin,
        ).length,
        styleElements: document.querySelectorAll("style").length,
        styleAttributes: document.querySelectorAll("[style]").length,
      }));
      // Only same-origin stylesheets, as linked files (exactly seven: the entry's, the Nearby screen chunk's (the page and the picker, METRO-112), the map layer's and the button stylesheet those two share, planning#177, the offline chip's, loaded with the deferred shell, planning#160, and since planning#193 the section nav's `SectionNav-*.css`, now drawn with two tabs, and `typography-*.css`, the typography and fields stylesheets Nearby shares with Settings; since planning#190 eight, with `ticket-*.css`, the component stylesheets Nearby shares with Route and fare; since planning#194 eleven, as Station detail shares parts with Nearby: `roundel-*.css` (with Route and fare too), `show-on-map-*.css` (the result stylesheet) and `fields-*.css`, split from `typography-*.css` because Station detail takes typography and not fields), allowed by
      // `style-src 'self'`; nothing inline (METRO-58, METRO-105).
      expect(styling).toEqual({
        stylesheets: 11,
        linked: 11,
        foreign: 0,
        styleElements: 0,
        styleAttributes: 0,
      });
    });
  });

  // WebKit used to report its own menu stylesheet for a <select> under this CSP (METRO-88), and the fixture
  // allowed that one notice. Playwright 1.66.0 WebKit (build 2405) logs nothing, locally on Windows and on
  // hosted Linux (planning#165), so the allowance is gone; this keeps a bare <select> free of console errors.
  test("METRO-88 WebKit logs no console error for a <select>", async ({ page, browserName }) => {
    test.skip(browserName !== "webkit", "WebKit-only behaviour");
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await installMapsStub(page);
    await page.goto("/");
    await expect(
      page.getByRole("heading", { level: 1, name: "Nearest Metro station" }),
    ).toBeVisible();
    // Settle point: reading the computed style and size makes WebKit style and lay out the <select> before
    // the call returns, which is where it applied its menu stylesheet and logged the notice. A console
    // message logged inside the call reaches the listener before the call's result does.
    const height = await page.evaluate(() => {
      const select = document.createElement("select");
      select.setAttribute("aria-label", "probe");
      document.querySelector("main")?.append(select);
      return getComputedStyle(select).display === "none" ? 0 : select.offsetHeight;
    });
    expect(height).toBeGreaterThan(0);
    await expect(page.getByRole("combobox", { name: "probe", exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  });

  // The rule behind the proof below, checked directly so the reason is explicit: every console error is a
  // problem unless the test allows it, and entries that are not errors are not.
  test("METRO-88 consoleProblems reports a CSP console error", () => {
    const csp = {
      type: "error",
      text: "Refused to load the image 'http://x.test/a.png' because it violates the following Content Security Policy directive: \"img-src 'self'\".",
    };
    expect(consoleProblems([csp], null)).toEqual([`console.error: ${csp.text}`]);
    expect(consoleProblems([csp], /violates the following/u)).toEqual([]);
    expect(consoleProblems([{ type: "info", text: csp.text }], null)).toEqual([]);
    expect(consoleProblems([csp, csp], null)).toEqual([
      `console.error: ${csp.text}`,
      `console.error: ${csp.text}`,
    ]);
  });

  // Fail closed: a test that forgets the Maps stub must not reach Google. Since METRO-114 the slice loads the Maps
  // script only when something asks (a text that wants places, METRO-163), so this test asks; without a stub
  // the fixture aborts that request and reports it, and this test fails by design (`test.fail`).
  test("METRO-88 the fixture fails a test that reaches a Google host without a stub", async ({
    page,
  }) => {
    test.fail();
    await page.goto("/");
    await expect(
      page.getByRole("heading", { level: 1, name: "Nearest Metro station" }),
    ).toBeVisible();
    const reached = page.waitForRequest(/^https:\/\/maps\.googleapis\.com\//u);
    await page
      .getByRole("combobox", { name: "Search a place or station", exact: true })
      .fill("Sample");
    await reached;
  });

  // Proves the console-error fixture itself: with no `allowedConsoleError`, the same blocked image must
  // fail the test. `test.fail` passes only when the fixture reports the violation.
  test("METRO-88 the console-error fixture fails a test that triggers a CSP violation", async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "console wording is verified on Chromium only");
    test.fail();
    const logged = page.waitForEvent("console", {
      predicate: (message) => BLOCKED_IMAGE.test(message.text()),
    });
    await installMapsStub(page);
    await page.goto("/");
    await expect(
      page.getByRole("heading", { level: 1, name: "Nearest Metro station" }),
    ).toBeVisible();
    await injectBlockedImage(page);
    await logged;
  });
});
