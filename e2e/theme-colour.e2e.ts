import type { Page } from "@playwright/test";

import { emulateMedia, expect, hydrated, test } from "./fixtures";
import { installMapsStub } from "./maps-stub";

/**
 * The browser's theme colour (status bar, tab strip) follows the chosen theme. "Effective" is what a browser uses: the
 * first `theme-color` tag whose media query matches right now.
 */
const COLOUR = { light: "#F2F6F6", dark: "#060A0A" } as const;
type Scheme = keyof typeof COLOUR;

const effective = (page: Page): Promise<string | null> =>
  page.evaluate(
    () =>
      [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].find(
        (tag) => matchMedia(tag.getAttribute("media") ?? "all").matches,
      )?.content ?? null,
  );

type Preference = "system" | "light" | "dark";
const NAME: Record<Preference, string> = { system: "System", light: "Light", dark: "Dark" };

/**
 * Waits until the page has fully taken `theme` and is idle. The button's name changes in the first frame of a press,
 * while the reveal still covers the page (`html.vt-theme`) and would swallow the next press.
 */
async function settled(page: Page, theme: Preference): Promise<void> {
  const root = page.locator("html");
  await expect(page.getByRole("button", { name: /^Theme: /u })).toHaveAccessibleName(
    new RegExp(`^Theme: ${NAME[theme]}[.]`, "u"),
  );
  if (theme === "system") await expect(root).not.toHaveAttribute("data-theme", /.+/u);
  else await expect(root).toHaveAttribute("data-theme", theme);
  await expect(root).not.toHaveClass(/(^|\s)vt-theme(\s|$)/u);
}

/** One press of the theme button, then the wait above: the next press never starts mid-reveal. */
async function pressTo(page: Page, theme: Preference): Promise<void> {
  await page.getByRole("button", { name: /^Theme: /u }).click();
  await settled(page, theme);
}

async function open(
  page: Page,
  scheme: Scheme,
  saved?: "light" | "dark" | "system",
): Promise<void> {
  await emulateMedia(page, { colorScheme: scheme });
  if (saved !== undefined) {
    await page.addInitScript((value) => localStorage.setItem("msf:v1:theme", value), saved);
  }
  await installMapsStub(page);
  // Line keeps the header's theme button at every width.
  await page.goto("/line");
  await expect(page.getByRole("button", { name: /^Theme: /u })).toBeVisible();
  // A press before React adopts the prerendered page does nothing.
  await hydrated(page);
}

test.describe("theme colour", () => {
  test("System follows the OS preference when it changes while the page is open", async ({
    page,
  }) => {
    await open(page, "light", "system");
    expect(await effective(page)).toBe(COLOUR.light);
    await page.emulateMedia({ colorScheme: "dark" });
    await expect.poll(() => effective(page)).toBe(COLOUR.dark);
    await page.emulateMedia({ colorScheme: "light" });
    await expect.poll(() => effective(page)).toBe(COLOUR.light);
  });

  test("The theme button cycles System, Light, Dark, System on a dark and a light OS, the colour with it", async ({
    page,
  }) => {
    for (const os of ["dark", "light"] as const) {
      await open(page, os);
      const steps = [
        ["light", COLOUR.light],
        ["dark", COLOUR.dark],
        ["system", COLOUR[os]],
      ] as const;
      await settled(page, "system");
      expect(await effective(page)).toBe(COLOUR[os]);
      for (const [theme, colour] of steps) {
        await pressTo(page, theme);
        expect(await effective(page), theme).toBe(colour);
      }
    }
  });

  test("The choice survives a reload, the colour is right before the body exists, and the next press works", async ({
    page,
  }) => {
    await open(page, "light");
    for (const theme of ["light", "dark"] as const) await pressTo(page, theme);
    expect(await effective(page)).toBe(COLOUR.dark);
    // On every later load, record the colour the moment the parser creates <body>: no timer, no flash.
    await page.addInitScript(() => {
      const seen: (string | null)[] = [];
      Reflect.set(window, "colourWhenBodyAppeared", seen);
      new MutationObserver((_records, observer) => {
        if (document.body === null) return;
        seen.push(
          document.querySelector('meta[name="theme-color"]')?.getAttribute("content") ?? null,
          document.documentElement.getAttribute("data-theme"),
        );
        observer.disconnect();
      }).observe(document, { childList: true, subtree: true });
    });
    await page.reload();
    await expect(page.getByRole("button", { name: /^Theme: Dark\./u })).toBeVisible();
    expect(await effective(page)).toBe(COLOUR.dark);
    expect(
      await page.evaluate((): unknown => Reflect.get(window, "colourWhenBodyAppeared")),
    ).toEqual([COLOUR.dark, "dark"]);
    // The button starts from the theme the reload kept.
    await settled(page, "dark");
    await pressTo(page, "system");
    expect(await effective(page)).toBe(COLOUR.light);
  });

  for (const [saved, os] of [
    ["light", "dark"],
    ["dark", "light"],
  ] as const) {
    test(`Saved ${saved} on a ${os} OS gives the ${saved} colour, then each press the next theme's`, async ({
      page,
    }) => {
      await open(page, os, saved);
      await settled(page, saved);
      expect(await effective(page), `saved ${saved}`).toBe(COLOUR[saved]);
      const order = ["system", "light", "dark"] as const;
      let at = order.indexOf(saved);
      for (let step = 0; step < 4; step += 1) {
        at = (at + 1) % order.length;
        const theme = order[at] ?? "system";
        await pressTo(page, theme);
        expect(await effective(page), `${theme} after saved ${saved}`).toBe(
          theme === "system" ? COLOUR[os] : COLOUR[theme],
        );
      }
    });
  }
});
