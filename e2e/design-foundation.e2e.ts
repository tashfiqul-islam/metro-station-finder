import type { Locator, Page } from "@playwright/test";

import { emulateMedia, expect, mediaMatches, screenReady, test } from "./fixtures";
import { installMapsStub } from "./maps-stub";

/**
 * The design foundation in the real build, under the enforced CSP: theme colours, script and font delivery, user
 * preferences and the sheet.
 */
const BG = { light: "rgb(242, 246, 246)", dark: "rgb(6, 10, 10)" } as const;

async function open(
  page: Page,
  saved?: "light" | "dark" | "system",
  path: "/" | "/line" = "/",
): Promise<void> {
  if (saved !== undefined) {
    await page.addInitScript((value) => localStorage.setItem("msf:v1:theme", value), saved);
  }
  await installMapsStub(page);
  await page.goto(path);
  await screenReady(page);
  if (path === "/") {
    await expect(
      page.getByRole("heading", { level: 1, name: "Nearest Metro station" }),
    ).toBeVisible();
  }
}

/** The shell's sheet and header, on Line: Nearby draws neither on a phone at rest. */
const openSheet = (page: Page): Promise<void> => open(page, undefined, "/line");

const background = (page: Page): Promise<string> =>
  page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test.describe("themes", () => {
  for (const [theme, other] of [
    ["light", "dark"],
    ["dark", "light"],
  ] as const) {
    test(`The ${theme} colours are painted for a ${theme} OS, and for a saved ${theme} theme on a ${other} OS`, async ({
      page,
    }) => {
      const root = page.locator("html");
      await emulateMedia(page, { colorScheme: theme });
      await open(page);
      await expect(root).not.toHaveAttribute("data-theme", /./u);
      expect(await background(page)).toBe(BG[theme]);
      await page.emulateMedia({ colorScheme: other });
      await open(page, theme);
      await expect(root).toHaveAttribute("data-theme", theme);
      expect(await background(page)).toBe(BG[theme]);
      await expect(root).toHaveCSS("color-scheme", theme);
    });
  }

  test("Blocked storage does not break the page and the OS preference applies", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new DOMException("blocked", "SecurityError");
        },
      });
    });
    // Reduced motion, so the button applies the theme at once: a View Transition waits for a frame, and hosted WebKit
    // can go seconds without one.
    await emulateMedia(page, { colorScheme: "dark", reducedMotion: "reduce" });
    await open(page, undefined, "/line");
    expect(await page.evaluate(() => document.documentElement.hasAttribute("data-theme"))).toBe(
      false,
    );
    expect(await background(page)).toBe(BG.dark);
    // The toggle still works for this page view.
    await page.getByRole("button", { name: "Theme: System. Switch to Light" }).click();
    await expect.poll(() => background(page)).toBe(BG.light);
  });
});

test.describe("script and style delivery under the enforced CSP", () => {
  test("theme-boot.js is a same-origin classic script in <head> and the page has no inline script or style", async ({
    page,
  }) => {
    await open(page);
    const structure = await page.evaluate(() => {
      const boot = document.head.querySelector("script[src='/theme-boot.js']");
      const scripts = [...document.querySelectorAll("script")];
      return {
        bootInHead: boot !== null,
        bootIsModule: boot?.getAttribute("type") === "module",
        bootDeferred: boot?.hasAttribute("defer") === true || boot?.hasAttribute("async") === true,
        inlineScripts: scripts.filter((script) => !script.hasAttribute("src")).length,
        styleElements: document.querySelectorAll("style").length,
        // Google's map element may write inline styles; ours never do.
        styleAttributes: document.querySelectorAll(
          "[style]:not(.gmap, .gmap *), .map__marks[style], .map__marks [style]",
        ).length,
      };
    });
    expect(structure).toEqual({
      bootInHead: true,
      bootIsModule: false,
      bootDeferred: false,
      inlineScripts: 0,
      styleElements: 0,
      styleAttributes: 0,
    });
    const response = await page.request.get("/theme-boot.js");
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toMatch(/javascript/u);
    expect(response.headers()["content-security-policy"]).toContain("script-src 'self' ");
    // `style-src` carries `'unsafe-inline'` for Google's map styles; `script-src` never does.
    const scriptParts = (response.headers()["content-security-policy"] ?? "")
      .split(";")
      .map((part) => part.trim())
      .filter((part) => /^(?:script-src(?:-elem|-attr)?|default-src)\s/u.test(part));
    // At least default-src and script-src; none of them, including the fallback ones, may allow inline script.
    expect(scriptParts.length).toBeGreaterThanOrEqual(2);
    for (const part of scriptParts) expect(part).not.toContain("unsafe-inline");
  });

  test("The Hanken Grotesk file is preloaded from /assets and the text is set in it", async ({
    page,
  }) => {
    await open(page);
    const preload = await page.evaluate(() => {
      const link = document.head.querySelector<HTMLLinkElement>("link[rel='preload'][as='font']");
      return {
        href: link?.getAttribute("href") ?? "",
        type: link?.type,
        crossorigin: link?.getAttribute("crossorigin"),
      };
    });
    expect(preload.href).toMatch(/^\/assets\/hanken-grotesk-latin-wght-[\w-]+\.woff2$/u);
    expect(preload.type).toBe("font/woff2");
    expect(preload.crossorigin).toBe("");
    const font = await page.request.get(preload.href);
    expect(font.status()).toBe(200);
    expect(font.headers()["cache-control"]).toContain("immutable");
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.fonts.check('16px "Hanken Grotesk"'))).toBe(true);
  });

  test("A first visit downloads Hanken Grotesk once, and not JetBrains Mono", async ({ page }) => {
    const fonts: string[] = [];
    page.on("request", (request) => {
      if (/\.woff2(\?|$)/u.test(request.url())) fonts.push(new URL(request.url()).pathname);
    });
    await open(page);
    await page.evaluate(() => document.fonts.ready);
    // Once, in every browser: the font face takes the preloaded file, and no other font file is requested.
    expect(fonts).toHaveLength(1);
    expect(fonts[0]).toMatch(/hanken-grotesk/u);
  });

  test("The licence notice for the fonts and icons is served", async ({ request }) => {
    const response = await request.get("/licenses.txt");
    expect(response.status()).toBe(200);
    const text = await response.text();
    for (const needle of [
      "SIL OPEN FONT LICENSE Version 1.1",
      "Hanken Grotesk",
      "JetBrains Mono",
      "ISC License",
      "Lucide",
    ]) {
      expect(text, needle).toContain(needle);
    }
  });
});

/** The longest of the element's transitions, in seconds. */
const longest = (target: Locator): Promise<number> =>
  target.evaluate((node) =>
    Math.max(
      ...getComputedStyle(node)
        .transitionDuration.split(",")
        .map((part) => Number.parseFloat(part)),
    ),
  );

test.describe("user preferences", () => {
  test("The panel and the buttons have transitions, and none under reduced motion", async ({
    page,
  }) => {
    for (const reducedMotion of ["no-preference", "reduce"] as const) {
      await emulateMedia(page, { reducedMotion });
      await openSheet(page);
      expect(await mediaMatches(page, `(prefers-reduced-motion: ${reducedMotion})`)).toBe(true);
      const panel = await longest(page.locator(".panel"));
      const button = await longest(page.getByRole("button", { name: /^Theme: /u }));
      if (reducedMotion === "reduce") expect(Math.max(panel, button)).toBeLessThan(0.001);
      else expect(button).toBeGreaterThan(0.05);
    }
  });

  test("Under forced colours controls get a system-colour border and the focus ring uses Highlight", async ({
    page,
    browserName,
  }) => {
    test.skip(browserName === "webkit", "WebKit does not emulate forced colours");
    await emulateMedia(page, { forcedColors: "active" });
    await open(page, undefined, "/");
    expect(await page.evaluate(() => matchMedia("(forced-colors: active)").matches)).toBe(true);
    const button = page.locator("button.ns-locate");
    expect(await button.evaluate((node) => getComputedStyle(node).borderTopWidth)).toBe("1px");
    await button.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    const outline = await button.evaluate((node) => getComputedStyle(node).outlineStyle);
    expect(outline).not.toBe("none");
  });

  // Only Chromium can emulate this preference, through DevTools; `scripts/gates/design-contrast.test.ts` checks that the
  // override exists for every theme.
  const SOLID_PANEL = { light: "rgb(250, 251, 252)", dark: "rgb(16, 18, 21)" } as const;
  const TRANSPARENCY_CASES = [
    { name: "OS dark, no saved theme", scheme: "dark", saved: undefined, solid: SOLID_PANEL.dark },
    {
      name: "OS light, no saved theme",
      scheme: "light",
      saved: undefined,
      solid: SOLID_PANEL.light,
    },
    {
      name: "saved dark under an OS light",
      scheme: "light",
      saved: "dark",
      solid: SOLID_PANEL.dark,
    },
    {
      name: "saved light under an OS dark",
      scheme: "dark",
      saved: "light",
      solid: SOLID_PANEL.light,
    },
  ] as const;
  for (const { name, scheme, saved, solid } of TRANSPARENCY_CASES) {
    test(`Reduced transparency makes the panel solid: ${name}`, async ({ page, browserName }) => {
      test.skip(
        browserName !== "chromium",
        "Only Chromium can emulate the preference, through DevTools",
      );
      await emulateMedia(page, { colorScheme: scheme });
      const session = await page.context().newCDPSession(page);
      await session.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-transparency", value: "reduce" }],
      });
      await open(page, saved, "/line");
      expect(
        await page.evaluate(() => matchMedia("(prefers-reduced-transparency: reduce)").matches),
        "this Chromium must report prefers-reduced-transparency under emulation",
      ).toBe(true);
      const panel = await page.locator(".panel").evaluate((node) => {
        const style = getComputedStyle(node);
        return { background: style.backgroundColor, filter: style.backdropFilter };
      });
      expect(panel.filter).toBe("none");
      expect(panel.background).toBe(solid);
      // The controls cluster, glass at every width, is solid too.
      const cluster = await page.locator(".ctl-cluster").evaluate((node) => {
        const style = getComputedStyle(node);
        return { background: style.backgroundColor, filter: style.backdropFilter };
      });
      expect(cluster).toEqual({ background: solid, filter: "none" });
    });
  }

  test("The mark animates on load with its set timings", async ({ page }) => {
    await emulateMedia(page, { reducedMotion: "no-preference" });
    await open(page);
    expect(await mediaMatches(page, "(prefers-reduced-motion: no-preference)")).toBe(true);
    const timing = (selector: string) =>
      page
        .locator(selector)
        .first()
        .evaluate((node) => {
          const style = getComputedStyle(node);
          return [style.animationName, style.animationDuration, style.animationDelay];
        });
    expect(await timing(".mark-anim-line")).toEqual(["mark-draw", "0.56s", "0.12s"]);
    expect(await timing(".mark-anim-station")).toEqual(["mark-pop", "0.44s", "0.42s"]);
    expect(await timing(".mark-anim-ping")).toEqual(["mark-ping-in", "0.56s", "0.68s"]);
  });

  test("Under reduced motion the mark is still, fully drawn", async ({ page }) => {
    await emulateMedia(page, { reducedMotion: "reduce" });
    await open(page);
    expect(await mediaMatches(page, "(prefers-reduced-motion: reduce)")).toBe(true);
    for (const selector of [".mark-anim-line", ".mark-anim-station", ".mark-anim-ping"]) {
      const style = await page
        .locator(selector)
        .first()
        .evaluate((node) => {
          const computed = getComputedStyle(node);
          return {
            name: computed.animationName,
            opacity: computed.opacity,
            dashoffset: computed.strokeDashoffset,
          };
        });
      expect(style.name, selector).toBe("none");
      expect(style.opacity, selector).toBe("1");
      if (selector === ".mark-anim-line") expect(style.dashoffset).toBe("0px");
    }
  });

  test.describe("below 768 px", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test("The section nav reserves its room under the sheet; without one the sheet sits at the bottom edge", async ({
      page,
    }) => {
      await openSheet(page);
      const bottomEdge = async (): Promise<number> => {
        const box = await page.locator(".panel").boundingBox();
        return Math.round((box?.y ?? 0) + (box?.height ?? 0));
      };
      // The tab bar and its gap reserve 84 px under the sheet.
      await expect(page.getByRole("navigation", { name: "Sections" })).toBeVisible();
      await expect(page.locator(".app")).toHaveClass("app");
      await expect.poll(bottomEdge).toBe(844 - 84);
      // Without tabs the shell has this class, and the sheet keeps only its 8 px gap.
      await page.locator(".app").evaluate((node) => node.classList.add("app--plain"));
      await expect.poll(bottomEdge).toBe(844 - 8);
      await page.locator(".app").evaluate((node) => node.classList.remove("app--plain"));
      // Full height keeps the top edge 64 px below the screen top in both cases.
      await page.locator(".app").evaluate((node) => node.setAttribute("data-snap", "full"));
      await expect
        .poll(async () => Math.round((await page.locator(".panel").boundingBox())?.y ?? 0))
        .toBe(64);
      await page.locator(".app").evaluate((node) => node.classList.add("app--plain"));
      await expect
        .poll(async () => Math.round((await page.locator(".panel").boundingBox())?.y ?? 0))
        .toBe(64);
      await page.locator(".app").evaluate((node) => node.classList.remove("app--plain"));
    });

    test("The sheet starts at half height; a tap, the arrow keys and a drag resize it and leave no style attribute", async ({
      page,
    }) => {
      await openSheet(page);
      const app = page.locator(".app");
      const grip = page.getByRole("button", { name: /^Resize panel/u });
      const panel = await page.locator(".panel").boundingBox();
      expect(Math.round(panel?.height ?? 0)).toBe(Math.round(844 * 0.58));
      expect((await page.locator(".panel__handle").boundingBox())?.height).toBe(44);
      const target = await grip.boundingBox();
      expect(target?.width).toBeGreaterThanOrEqual(44);
      expect(target?.height).toBe(44);
      await expect(app).toHaveAttribute("data-snap", "half");
      await grip.click();
      await expect(app).toHaveAttribute("data-snap", "full");
      await grip.focus();
      await page.keyboard.press("ArrowDown");
      await expect(app).toHaveAttribute("data-snap", "half");
      await page.keyboard.press("ArrowDown");
      await expect(app).toHaveAttribute("data-snap", "peek");
      expect(await grip.getAttribute("aria-label")).toBe(
        "Resize panel. Now peek height. Drag, or use the arrow keys.",
      );

      // The sheet animates to peek (262 px); measure the grip only once it has stopped.
      await expect
        .poll(async () => Math.round((await page.locator(".panel").boundingBox())?.height ?? 0))
        .toBe(262);
      const box = await grip.boundingBox();
      if (box === null) throw new Error("the grip has no box");
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y - 150, { steps: 6 });
      expect(await app.evaluate((node) => node.style.getPropertyValue("--sheet-h"))).toMatch(
        /^\d+(\.\d+)?px$/u,
      );
      await expect(page.locator(".panel")).toHaveAttribute("data-dragging", "");
      await page.mouse.up();
      await expect(app).toHaveAttribute("data-snap", "half");
      expect(await app.evaluate((node) => node.style.getPropertyValue("--sheet-h"))).toBe("");
      await expect(page.locator(".panel")).not.toHaveAttribute("data-dragging", /.*/u);
      // Google's map element may write inline styles; ours never do.
      expect(
        await page.evaluate(
          () =>
            document.querySelectorAll(
              "[style]:not(.gmap, .gmap *), .map__marks[style], .map__marks [style]",
            ).length,
        ),
      ).toBe(0);
    });

    test("Tab from the handle into the content of a peeking sheet opens it to half", async ({
      page,
    }) => {
      await openSheet(page);
      const app = page.locator(".app");
      const grip = page.getByRole("button", { name: /^Resize panel/u });
      await grip.focus();
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowDown");
      await expect(app).toHaveAttribute("data-snap", "peek");
      await page.keyboard.press("Tab"); // "Make panel larger", still a handle control
      await expect(app).toHaveAttribute("data-snap", "peek");
      await page.keyboard.press("Tab"); // first control in the content
      await expect(app).toHaveAttribute("data-snap", "half");
      expect(
        await page.evaluate(() => document.activeElement?.closest(".panel__scroll") !== null),
      ).toBe(true);
    });

    test("At 390 px in dark nothing overflows the page's width", async ({ page }) => {
      await open(page, "dark", "/");
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBe(0);
    });
  });
});
