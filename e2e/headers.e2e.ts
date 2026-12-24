import type { Page } from "@playwright/test";

import { animationsSettled, consoleProblems, expect, screenReady, test } from "./fixtures";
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

test.describe("security headers and caching", () => {
  test("Pages and API answers carry the security headers", async ({ request }) => {
    for (const path of ["/", "/deep/link", "/api/unknown"]) {
      const headers = (await request.get(path)).headers();
      expect(headers, path).toMatchObject(shared);
      // An enforced CSP guards pages; the JSON API has none. No Report-Only policy anywhere, and HSTS never has
      // `preload`.
      expect(headers["content-security-policy"] !== undefined, path).toBe(
        !path.startsWith("/api/"),
      );
      expect(headers["content-security-policy-report-only"], path).toBeUndefined();
      expect(headers["strict-transport-security"], path).not.toContain("preload");
    }
  });

  test("The served CSP allows inline styles and the Google font hosts, nothing broader", async ({
    request,
  }) => {
    const policy = (await request.get("/")).headers()["content-security-policy"] ?? "";
    const sources = (name: string): string[] | undefined =>
      policy
        .split(";")
        .map((part) => part.trim().split(/\s+/u))
        .find(([directive]) => directive === name)
        ?.slice(1);
    // No hash or nonce: a browser ignores `'unsafe-inline'` while one is in the same directive.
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
    // `'unsafe-inline'` only in style-src, in no other directive.
    const inline = policy
      .split(";")
      .map((part) => part.trim())
      .filter((part) => part.split(/\s+/u).includes("'unsafe-inline'"))
      .map((part) => part.split(/\s+/u)[0]);
    expect(inline).toEqual(["style-src"]);
    expect(policy).not.toMatch(/'(?:sha256|sha384|sha512|nonce)-/u);
  });

  test("The hashed asset is immutable; / and /index.html are not", async ({ request }) => {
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

  test("A missing /assets/ file is never served as immutable", async ({ request }) => {
    for (const path of ["/assets/does-not-exist.js", "/assets/nested/missing.css"]) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(404);
      expect(response.headers(), path).toMatchObject({ ...shared, "cache-control": "no-store" });
      expect(response.headers()["cache-control"] ?? "", path).not.toContain("immutable");
    }
  });

  // The fixture fails a test on Chromium's console error for a CSP violation; the tests below prove it. Firefox and
  // WebKit word the message differently, so the text is checked on Chromium only.
  const BLOCKED_IMAGE = /violates the following Content Security Policy directive/u;

  test.describe("CSP console errors", () => {
    test.use({ allowedConsoleError: BLOCKED_IMAGE });

    test("A blocked image is logged at error level", async ({ page, browserName }) => {
      test.skip(browserName !== "chromium", "console wording is verified on Chromium only");
      const violations = collect(page);
      await installMapsStub(page);
      await page.goto("/");
      await screenReady(page);
      await expect(
        page.getByRole("heading", { level: 1, name: "Nearest Metro station" }),
      ).toBeVisible();
      await injectBlockedImage(page);
      await expect.poll(() => violations.length).toBeGreaterThan(0);
      expect(violations[0]?.level).toBe("error");
      expect(violations[0]?.text).toMatch(BLOCKED_IMAGE);
      expect(violations[0]?.text).not.toContain("report-only");
    });

    test("The app itself produces no CSP violation", async ({ page }) => {
      const violations = collect(page);
      await installMapsStub(page);
      await page.goto("/");
      await screenReady(page);
      await expect(
        page.getByRole("heading", { level: 1, name: "Nearest Metro station" }),
      ).toBeVisible();
      // Every stylesheet has loaded and nothing is still arriving: a late one could still be refused.
      await animationsSettled(page);
      await page.waitForLoadState("networkidle");
      expect(violations).toEqual([]);
    });
  });

  // WebKit once logged a CSP error for its own menu stylesheet when a page drew a <select>.
  test("WebKit logs no console error for a <select>", async ({ page, browserName }) => {
    test.skip(browserName !== "webkit", "WebKit-only behaviour");
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await installMapsStub(page);
    await page.goto("/");
    await screenReady(page);
    await expect(
      page.getByRole("heading", { level: 1, name: "Nearest Metro station" }),
    ).toBeVisible();
    // Reading the computed style and size makes WebKit style and lay out the <select> before the call returns, so any
    // message it logs reaches the listener first.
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

  test("Every console error is a problem unless the test allows it", () => {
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

  // The app asks for the Maps script when it opens. With no stub the fixture aborts and reports it, so this test must
  // fail: a test that forgets the stub never reaches Google.
  test("The fixture fails a test that reaches a Google host without a stub", async ({ page }) => {
    test.fail();
    const reached = page.waitForRequest(/^https:\/\/maps\.googleapis\.com\//u);
    await page.goto("/");
    await screenReady(page);
    await expect(
      page.getByRole("heading", { level: 1, name: "Nearest Metro station" }),
    ).toBeVisible();
    await reached;
  });

  // With no `allowedConsoleError`, the same blocked image must fail the test.
  test("The console-error fixture fails a test that triggers a CSP violation", async ({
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
    await screenReady(page);
    await expect(
      page.getByRole("heading", { level: 1, name: "Nearest Metro station" }),
    ).toBeVisible();
    await injectBlockedImage(page);
    await logged;
  });
});
