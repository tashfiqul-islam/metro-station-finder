import type { Page } from "@playwright/test";

import { axeBuilder, emulateMedia, expect, mediaMatches, screenReady, test } from "./fixtures";
import { installMapsStub } from "./maps-stub";

/**
 * METRO-105: the design foundation in the real build, served with the real enforced CSP. Light and dark are
 * the Lagoon tokens (`--color-bg` #F2F6F6 and #060A0A); the maps stub keeps every request off Google.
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

/**
 * planning#355: Nearby is map-first (no sheet at rest, the search card in the header's place on a phone), so the
 * shell's sheet and header, the header's theme button and the panel's material are checked on Line, which keeps them
 * at every width.
 */
const openSheet = (page: Page): Promise<void> => open(page, undefined, "/line");

const background = (page: Page): Promise<string> =>
  page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test.describe("themes", () => {
  for (const theme of ["light", "dark"] as const) {
    test(`METRO-105 the saved ${theme} theme paints the ${theme} tokens and the shell and slice pass axe`, async ({
      page,
    }) => {
      await open(page, theme, "/");
      expect(await page.evaluate(() => document.documentElement.dataset["theme"])).toBe(theme);
      expect(await background(page)).toBe(BG[theme]);
      expect(
        await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme),
      ).toBe(theme);
      const results = await axeBuilder(page).analyze();
      expect(results.violations.map((violation) => violation.id)).toEqual([]);
    });
  }

  for (const scheme of ["light", "dark"] as const) {
    test(`METRO-105 with no saved theme the OS ${scheme} preference decides, without a data-theme`, async ({
      page,
    }) => {
      await emulateMedia(page, { colorScheme: scheme });
      await open(page);
      expect(await page.evaluate(() => document.documentElement.hasAttribute("data-theme"))).toBe(
        false,
      );
      expect(await background(page)).toBe(BG[scheme]);
      const results = await axeBuilder(page).analyze();
      expect(results.violations.map((violation) => violation.id)).toEqual([]);
    });
  }

  test("METRO-105 the theme is on <html> before the body exists, so there is no flash", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem("msf:v1:theme", "dark");
      const seen: (string | null)[] = [];
      Reflect.set(window, "themeWhenBodyAppeared", seen);
      new MutationObserver((_records, observer) => {
        if (document.body !== null) {
          seen.push(document.documentElement.getAttribute("data-theme"));
          observer.disconnect();
        }
      }).observe(document, { childList: true, subtree: true });
    });
    await open(page);
    const seen = await page.evaluate((): unknown => Reflect.get(window, "themeWhenBodyAppeared"));
    expect(seen).toEqual(["dark"]);
  });

  test("METRO-105 blocked storage does not break the page and the OS preference applies", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new DOMException("blocked", "SecurityError");
        },
      });
    });
    // Reduced motion, as in the theme cycle below: the toggle then applies at once. With motion the change runs in a
    // View Transition's update callback, which waits for a rendering update (CSS View Transitions 1, "setup view
    // transition"), and hosted WebKit can go seconds without one (planning#204), past this poll (planning#268). The
    // reveal has its own test; this one is about blocked storage.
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

  test("METRO-105 the header button cycles System, Light, Dark, System and the choice survives a reload", async ({
    page,
  }) => {
    await emulateMedia(page, { colorScheme: "dark", reducedMotion: "reduce" });
    await open(page, undefined, "/line");
    const attribute = (): Promise<string | null> =>
      page.evaluate(() => document.documentElement.getAttribute("data-theme"));
    await page.getByRole("button", { name: "Theme: System. Switch to Light" }).click();
    await expect.poll(attribute).toBe("light");
    await expect.poll(() => background(page)).toBe(BG.light);
    await page.getByRole("button", { name: "Theme: Light. Switch to Dark" }).click();
    await expect.poll(attribute).toBe("dark");
    await page.reload();
    await screenReady(page);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await attribute()).toBe("dark");
    await expect(page.getByRole("button", { name: "Theme: Dark. Switch to System" })).toBeVisible();
    await page.getByRole("button", { name: "Theme: Dark. Switch to System" }).click();
    await expect.poll(attribute).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem("msf:v1:theme"))).toBe("system");
  });

  test("METRO-105 the reveal runs where View Transitions exist and leaves no marker behind", async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "View Transitions timing is checked on Chromium");
    await open(page, "light", "/line");
    await page.getByRole("button", { name: "Theme: Light. Switch to Dark" }).click();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.dataset["theme"]))
      .toBe("dark");
    await expect
      .poll(() => page.evaluate(() => document.documentElement.classList.contains("vt-theme")))
      .toBe(false);
    expect(await background(page)).toBe(BG.dark);
  });
});

test.describe("script and style delivery under the enforced CSP", () => {
  test("METRO-105 theme-boot.js is a same-origin classic script in <head> and the page has no inline script or style", async ({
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
        // planning#353: Google's map element (`.gmap`, the stub's) is drawn on open and writes inline styles; ours
        // never do. Our marks svg inside it is still counted.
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
    // `style-src` carries `'unsafe-inline'` for Google's map styles (planning#196); `script-src` never does.
    const scriptParts = (response.headers()["content-security-policy"] ?? "")
      .split(";")
      .map((part) => part.trim())
      .filter((part) => /^(?:script-src(?:-elem|-attr)?|default-src)\s/u.test(part));
    // At least default-src and script-src; none of them, including the fallback ones, may allow inline script.
    expect(scriptParts.length).toBeGreaterThanOrEqual(2);
    for (const part of scriptParts) expect(part).not.toContain("unsafe-inline");
  });

  test("METRO-105 the Hanken Grotesk file is preloaded from /assets and the text is set in it", async ({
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

  test("METRO-105 planning#335 a first visit downloads Hanken Grotesk once, and not JetBrains Mono", async ({
    page,
  }) => {
    const fonts: string[] = [];
    page.on("request", (request) => {
      if (/\.woff2(\?|$)/u.test(request.url())) fonts.push(new URL(request.url()).pathname);
    });
    await open(page);
    await page.evaluate(() => document.fonts.ready);
    // planning#335: once, in every browser: the font face takes the preloaded file (WebKit fetched it twice while the
    // preview server answered with `Vary: Origin`), and no other font file is requested.
    expect(fonts).toHaveLength(1);
    expect(fonts[0]).toMatch(/hanken-grotesk/u);
  });

  test("METRO-105 the licence notice for the fonts and icons is served", async ({ request }) => {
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

/** "0.01s, 0.2s" to [0.01, 0.2]. */
const seconds = (value: string): number[] =>
  value.split(",").map((part) => Number.parseFloat(part));

test.describe("user preferences", () => {
  test("METRO-105 reduced motion stops transitions and animations", async ({ page }) => {
    await emulateMedia(page, { reducedMotion: "reduce" });
    await open(page, undefined, "/line");
    expect(await mediaMatches(page, "(prefers-reduced-motion: reduce)")).toBe(true);
    const durations = {
      panel: seconds(
        await page.locator(".panel").evaluate((n) => getComputedStyle(n).transitionDuration),
      ),
      button: seconds(
        await page
          .getByRole("button", { name: /^Theme: /u })
          .evaluate((n) => getComputedStyle(n).transitionDuration),
      ),
    };
    for (const value of [...durations.panel, ...durations.button])
      expect(value).toBeLessThan(0.001);
  });

  test("METRO-105 without the preference the panel and button keep their transitions", async ({
    page,
  }) => {
    await emulateMedia(page, { reducedMotion: "no-preference" });
    await open(page, undefined, "/line");
    expect(await mediaMatches(page, "(prefers-reduced-motion: no-preference)")).toBe(true);
    const duration = await page
      .getByRole("button", { name: /^Theme: /u })
      .evaluate((node) => Number.parseFloat(getComputedStyle(node).transitionDuration));
    expect(duration).toBeGreaterThan(0.05);
  });

  test("METRO-105 forced colours: controls get a system-colour border and the focus ring uses Highlight", async ({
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
    const results = await axeBuilder(page).analyze();
    expect(results.violations.map((violation) => violation.id)).toEqual([]);
  });

  // Playwright has no reduced-transparency option, so Chromium is driven through DevTools. Only Chromium can
  // do this, so the other browsers skip; `scripts/gates/design-contrast.test.ts` asserts the override exists for
  // every theme selector as text. In Chromium a build that cannot emulate the preference fails here.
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
    test(`METRO-105 reduced transparency makes the panel solid: ${name}`, async ({
      page,
      browserName,
    }) => {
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
      // The controls cluster (planning#160), glass at every width, is solid too.
      const cluster = await page.locator(".ctl-cluster").evaluate((node) => {
        const style = getComputedStyle(node);
        return { background: style.backgroundColor, filter: style.backdropFilter };
      });
      expect(cluster).toEqual({ background: solid, filter: "none" });
    });
  }

  // Revision 10 (planning#160): the phone brand chip is 52 px tall (`--ctl-h`, handoff "Target size"); from 768 px
  // the brand sits on the sidebar's top row at the 44 px target.
  for (const [width, height, wide, brandHeight] of [
    [390, 844, false, 52],
    [1280, 800, true, 44],
  ] as const) {
    test(`METRO-105 the header shows the mark and wordmark as the one Home link at ${width} px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await openSheet(page);
      const home = page
        .getByRole("banner")
        .getByRole("link", { name: "Metro Station Finder, home" });
      await expect(home).toHaveCount(1);
      await expect(home).toBeVisible();
      expect(await home.getAttribute("href")).toBe("/");
      expect((await home.boundingBox())?.height).toBe(brandHeight);
      const mark = await home.locator("svg.mark").boundingBox();
      expect(Math.round(mark?.width ?? 0)).toBe(24);
      await expect(home.locator(".brand__name-a")).toBeVisible();
      // The full name shows from 768 px; on phones only "Metro" (the link's name always holds the full name).
      if (wide) await expect(home.locator(".brand__name-b")).toBeVisible();
      else await expect(home.locator(".brand__name-b")).toBeHidden();
      // The brand is the one Home link. Since planning#193 the section nav is drawn (two tabs), and its Nearby tab
      // is the only other link to "/": a section link, not a Home link (the one-route state is unit-tested in
      // AppRoutes.table.test.tsx). planning#229: the nav renders after the lazy route table loads, so the read retries.
      await expect
        .poll(async () =>
          (
            await page.evaluate(() =>
              [...document.querySelectorAll("a[href='/']")].map((link) =>
                link.closest("nav") === null ? "outside nav" : (link.textContent ?? "").trim(),
              ),
            )
          ).toSorted(),
        )
        .toEqual(["Nearby", "outside nav"]);
    });
  }

  for (const theme of ["light", "dark"] as const) {
    test(`METRO-105 the header brand passes axe and keeps its accessible name in ${theme}`, async ({
      page,
    }) => {
      await open(page, theme, "/line");
      const results = await axeBuilder(page).include("header").analyze();
      expect(results.violations.map((violation) => violation.id)).toEqual([]);
      await expect(page.getByRole("link", { name: "Metro Station Finder, home" })).toBeVisible();
    });
  }

  test("METRO-105 the mark animates on load with the handoff timings", async ({ page }) => {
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

  test("METRO-105 under reduced motion the mark is still, fully drawn", async ({ page }) => {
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

  test("METRO-105 at 1280 px the panel is a sidebar and the sheet handle is not in the page", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page);
    const box = await page.locator(".panel").boundingBox();
    expect(box?.width).toBe(400);
    expect(box?.x).toBe(12);
    await expect(page.getByRole("button", { name: /^Resize panel/u })).toBeHidden();
  });

  test.describe("below 768 px", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test("METRO-105 the drawn section nav reserves its room under the sheet; without one the sheet sits at the bottom edge", async ({
      page,
    }) => {
      await openSheet(page);
      const bottomEdge = async (): Promise<number> => {
        const box = await page.locator(".panel").boundingBox();
        return Math.round((box?.y ?? 0) + (box?.height ?? 0));
      };
      // planning#193: two routes have a tab, so AppShell renders the SectionNav and omits `app--plain`; the
      // tab bar and its gap reserve 84 px under the sheet.
      await expect(page.getByRole("navigation", { name: "Sections" })).toBeVisible();
      await expect(page.locator(".app")).toHaveClass("app");
      await expect.poll(bottomEdge).toBe(844 - 84);
      // What AppShell does with one route (unit-tested in AppRoutes.table.test.tsx and AppShell.test.tsx): the
      // class is present, and with no safe-area inset in this emulation the sheet keeps only its 8 px gap.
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

    test("METRO-105 the sheet is a bottom sheet at half height with a 44 px handle row", async ({
      page,
    }) => {
      await openSheet(page);
      const panel = await page.locator(".panel").boundingBox();
      expect(Math.round(panel?.height ?? 0)).toBe(Math.round(844 * 0.58));
      const handle = await page.locator(".panel__handle").boundingBox();
      expect(handle?.height).toBe(44);
      const grip = await page.getByRole("button", { name: /^Resize panel/u }).boundingBox();
      expect(grip?.width).toBeGreaterThanOrEqual(44);
      expect(grip?.height).toBe(44);
    });

    test("METRO-105 tap cycles, arrow keys resize, dragging writes --sheet-h by CSSOM and leaves no style attribute", async ({
      page,
    }) => {
      await openSheet(page);
      const app = page.locator(".app");
      const grip = page.getByRole("button", { name: /^Resize panel/u });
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
      // planning#353: Google's map element writes inline styles (the stub's too); ours never do.
      expect(
        await page.evaluate(
          () =>
            document.querySelectorAll(
              "[style]:not(.gmap, .gmap *), .map__marks[style], .map__marks [style]",
            ).length,
        ),
      ).toBe(0);
    });

    test("METRO-105 Tab from the handle into the content of a peeking sheet opens it to half", async ({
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

    test("METRO-105 the slice is reachable and axe passes at 390 px in dark", async ({ page }) => {
      await open(page, "dark", "/");
      const results = await axeBuilder(page).analyze();
      expect(results.violations.map((violation) => violation.id)).toEqual([]);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBe(0);
    });
  });
});
