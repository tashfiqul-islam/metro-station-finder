import type { Locator, Page } from "@playwright/test";

import {
  animationsSettled,
  emulateMedia,
  expect,
  mediaMatches,
  screenReady,
  test,
  triggerReady,
} from "./fixtures";
import { installMapsStub, placeSearch, searchForPlace } from "./maps-stub";

/**
 * planning#301: accessibility defects from the 2026-12-16 audit. Geometry is read from computed style and layout,
 * never from screenshots. Synthetic places only; the Maps stub answers every Google call.
 */
const PHONE = { width: 390, height: 844 } as const;

async function open(page: Page, path = "/"): Promise<void> {
  await installMapsStub(page);
  await page.goto(path);
  await screenReady(page);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

/**
 * Whether the element is fully inside its scroll container's visible box and is the element hit at its centre
 * (nothing such as the tab bar paints over it). Read once; callers poll it.
 */
function inView(target: Locator): Promise<{ inside: boolean; hit: string }> {
  return target.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const scroller = element.closest(".panel__scroll");
    const box = (scroller ?? document.documentElement).getBoundingClientRect();
    const inside =
      rect.top >= box.top - 0.5 &&
      rect.bottom <= box.bottom + 0.5 &&
      rect.top >= 0 &&
      rect.bottom <= innerHeight;
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return {
      inside,
      hit:
        hit !== null && element.contains(hit)
          ? "self"
          : [hit?.tagName ?? "none", ...(hit?.classList ?? [])].join("."),
    };
  });
}

/**
 * The ancestors whose overflow clips the element's focus outline (outline width plus offset, on every side), named
 * `tag.class`. Empty when the whole ring is drawn. Fails when no outline is drawn at all.
 */
function ringClippedBy(target: Locator): Promise<string[]> {
  return target.evaluate((element) => {
    const style = getComputedStyle(element);
    if (style.outlineStyle === "none" || Number.parseFloat(style.outlineWidth) <= 0) {
      return ["no outline drawn"];
    }
    const reach = Number.parseFloat(style.outlineWidth) + Number.parseFloat(style.outlineOffset);
    const rect = element.getBoundingClientRect();
    const ring = {
      top: rect.top - reach,
      left: rect.left - reach,
      bottom: rect.bottom + reach,
      right: rect.right + reach,
    };
    const clippers: string[] = [];
    for (let node = element.parentElement; node !== null; node = node.parentElement) {
      const own = getComputedStyle(node);
      // Past a fixed box (Nearby's floating search card on a phone, planning#355) no ancestor's overflow clips.
      const fixed = own.position === "fixed";
      if (own.overflowX === "visible" && own.overflowY === "visible") {
        if (fixed) break;
        continue;
      }
      const box = node.getBoundingClientRect();
      // The padding box: the border is outside the clip.
      const top = box.top + node.clientTop;
      const left = box.left + node.clientLeft;
      const fits =
        ring.top >= top - 0.5 &&
        ring.left >= left - 0.5 &&
        ring.bottom <= top + node.clientHeight + 0.5 &&
        ring.right <= left + node.clientWidth + 0.5;
      if (!fits) clippers.push([node.tagName.toLowerCase(), ...node.classList].join("."));
      if (fixed) break;
    }
    return clippers;
  });
}

test.describe("focus not obscured after a search on a phone (planning#301, WCAG 2.4.11)", () => {
  test.use({ viewport: PHONE });

  for (const motion of ["no-preference", "reduce"] as const) {
    test(`planning#301 after a place search the focused result heading is in the visible part of the sheet (motion ${motion})`, async ({
      page,
    }) => {
      // Before the app loads: on Firefox the helper first visits a static file (see `emulateMedia`).
      await emulateMedia(page, { reducedMotion: motion });
      await open(page);
      expect(await mediaMatches(page, `(prefers-reduced-motion: ${motion})`)).toBe(true);
      await searchForPlace(page, "uttara");
      const heading = page.getByRole("heading", { level: 2, name: "Uttara North" });
      await expect(heading).toBeFocused();
      // planning#355: the directions sheet peeks, and its focused heading keeps the peek.
      await expect.poll(() => page.locator(".app").getAttribute("data-snap")).toBe("peek");
      await animationsSettled(page);
      await expect.poll(() => inView(heading)).toEqual({ inside: true, hit: "self" });
    });
  }

  test("planning#301 after a station pick from the keyboard the focused result heading is in the visible part of the sheet", async ({
    page,
  }) => {
    await open(page);
    await placeSearch(page).fill("karwan");
    // planning#355: the list opens in the floating search card; no sheet is drawn while typing.
    await expect(page.locator(".app")).toHaveAttribute("data-sheet", "none");
    await placeSearch(page).press("Enter");
    const heading = page.getByRole("heading", { level: 2, name: "Karwan Bazar" });
    await expect(heading).toBeFocused();
    await animationsSettled(page);
    await expect.poll(() => inView(heading)).toEqual({ inside: true, hit: "self" });
  });
});

test.describe("focus rings (planning#301)", () => {
  test("planning#301 the command palette input draws its whole focus ring", async ({ page }) => {
    await open(page, "/line");
    await triggerReady(page);
    await page.keyboard.press("Control+k");
    const name = "Search stations and actions";
    const dialog = page.getByRole("dialog", { name });
    await dialog.waitFor();
    const input = dialog.getByRole("combobox", { name });
    await expect(input).toBeFocused();
    await animationsSettled(page);
    expect(await input.evaluate((element) => element.matches(":focus-visible"))).toBe(true);
    expect(await ringClippedBy(input)).toEqual([]);
  });

  test("planning#301 the search field draws one focus ring, pill-shaped like the field, inside it", async ({
    page,
  }) => {
    await open(page);
    const input = placeSearch(page);
    await input.focus();
    await animationsSettled(page);
    const look = await input.evaluate((element) => {
      const field = element.closest(".search");
      if (field === null) throw new Error("no .search around the input");
      const own = getComputedStyle(element);
      const box = getComputedStyle(field);
      const a = element.getBoundingClientRect();
      const b = field.getBoundingClientRect();
      return {
        focusVisible: element.matches(":focus-visible"),
        outline: own.outlineStyle !== "none" && Number.parseFloat(own.outlineWidth) > 0,
        // The field draws no second ring in the focus colour.
        fieldRingInFocusColour: box.boxShadow.includes(own.outlineColor),
        // planning#348 c3: nor a halo around it; only its inset hairline.
        fieldOuterShadow: box.boxShadow
          .split(/,(?![^(]*\))/u)
          .some((part) => !part.includes("inset")),
        // The ring (inset, so the input's own box) lies inside the field, with the field's pill corners.
        insideField:
          a.top >= b.top && a.left >= b.left && a.bottom <= b.bottom && a.right <= b.right,
        sameCorners: own.borderTopLeftRadius === box.borderTopLeftRadius,
        inset: own.outlineOffset === `-${own.outlineWidth}`,
      };
    });
    expect(look).toEqual({
      focusVisible: true,
      outline: true,
      fieldRingInFocusColour: false,
      fieldOuterShadow: false,
      insideField: true,
      sameCorners: true,
      inset: true,
    });
    expect(await ringClippedBy(input)).toEqual([]);
  });
});

test.describe("text at 200 % (planning#301, WCAG 1.4.4)", () => {
  test.use({ viewport: PHONE });

  // Nearby is the first screen; Settings is the longest label.
  for (const { path, name } of [
    { path: "/", name: "Nearby" },
    { path: "/settings", name: "Settings" },
  ]) {
    test(`planning#301 the current tab's label (${name}) is not clipped with text at 200 %`, async ({
      page,
    }) => {
      await open(page, path);
      const nav = page.getByRole("navigation", { name: "Sections" });
      // The nav is a deferred shell chunk with no pending state (planning#255): wait for it as `mapReady` waits for
      // the map, bounded by the test timeout, then assert. A failed chunk still fails the assertion.
      await nav.waitFor();
      await expect(nav).toBeVisible();
      // 200 % text: every size is in rem, so the root size doubles them all (CSSOM, as the CSP allows).
      await page.evaluate(() => document.documentElement.style.setProperty("font-size", "200%"));
      await animationsSettled(page);
      const label = nav.locator('[aria-current="page"] .tabs__label');
      await expect(label).toHaveText(name);
      const fit = await label.evaluate((element) => {
        const item = element.closest(".tabs__item");
        if (item === null) throw new Error("no tab around the label");
        const own = element.getBoundingClientRect();
        const tab = item.getBoundingClientRect();
        return {
          whole: element.scrollWidth <= element.clientWidth,
          insideTab: own.left >= tab.left - 0.5 && own.right <= tab.right + 0.5,
        };
      });
      expect(fit).toEqual({ whole: true, insideTab: true });
    });
  }
});
