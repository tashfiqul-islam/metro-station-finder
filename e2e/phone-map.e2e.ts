import type { Locator, Page } from "@playwright/test";

import { emulateMedia, expect, mediaMatches, mapReady, screenReady, test } from "./fixtures";
import { installMapsStub, placeSearch } from "./maps-stub";

/** The schematic map on a phone: it fills the space the sheet leaves, and labels and pins keep their size on screen. */
const MAP_NAME = "Schematic map of MRT Line 6";
// The frame at peek: 64 px above it, and below it the 262 px peek, the tab bar (64 + 20) and an 8 px gap.
const peekFrame = (height: number): number => height - (64 + 262 + 64 + 20 + 8);
const SIZES = [
  { name: "320 px", width: 320, height: 652 },
  { name: "390 px", width: 390, height: 844 },
] as const;
const PHONE = SIZES[1];
async function open(
  page: Page,
  size: { width: number; height: number },
  path: "/" | "/line" = "/",
): Promise<Locator> {
  await page.setViewportSize(size);
  // The stub's map never reports idle, so the schematic stays drawn after a search.
  await installMapsStub(page, { holdIdle: true });
  await page.goto(path);
  await screenReady(page);
  await mapReady(page);
  const map = page.getByRole("application", { name: MAP_NAME, exact: true });
  await expect(map).toBeVisible();
  return map;
}

/** The on-screen height, in CSS pixels, of the font of the first element matching `selector`. */
async function screenFontPx(page: Page, selector: string): Promise<number> {
  return page
    .locator(selector)
    .first()
    .evaluate((node) => {
      if (!(node instanceof SVGTextElement)) throw new Error("not text");
      const matrix = node.getScreenCTM();
      if (matrix === null) throw new Error("no layout");
      return Number.parseFloat(node.getAttribute("font-size") ?? "0") * matrix.a;
    });
}

const snapButton = (page: Page) => page.locator(".panel__grip");

async function setSnap(page: Page, snap: "peek" | "half" | "full"): Promise<void> {
  const app = page.locator(".app");
  for (let press = 0; press < 3; press += 1) {
    if ((await app.getAttribute("data-snap")) === snap) return;
    await snapButton(page).click();
  }
  await expect(app).toHaveAttribute("data-snap", snap);
}

for (const size of SIZES) {
  test.describe(`phone map at ${size.name}`, () => {
    test("The map spans the screen, nothing scrolls sideways and the labels are readable", async ({
      page,
    }) => {
      const map = await open(page, size, "/line");
      const box = await map.boundingBox();
      expect(box?.x).toBe(0);
      expect(box?.width).toBe(size.width);
      const scroll = await page.evaluate(() => ({
        page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        body: document.body.scrollWidth - document.documentElement.clientWidth,
      }));
      expect(scroll).toEqual({ page: 0, body: 0 });
      // The end stations are named at the fit view, whatever the sheet height.
      expect(await screenFontPx(page, "svg.map .map__pill-text")).toBeCloseTo(12.5, 1);
      await expect(page.locator("svg.map text.map__label")).toHaveCount(0);
      await page.getByRole("button", { name: "Zoom in", exact: true }).click();
      // Every station is named from here, except one whose label would overlap another (labels.ts).
      await expect.poll(() => page.locator("svg.map text.map__label").count()).toBeGreaterThan(8);
      expect(await screenFontPx(page, "svg.map text.map__label")).toBeCloseTo(11.5, 1);
      await page.getByRole("button", { name: "Zoom in", exact: true }).click();
      expect(await screenFontPx(page, "svg.map text.map__label")).toBeCloseTo(11.5, 1);
    });

    test("The map's fit area follows the sheet from peek to half to full", async ({ page }) => {
      const map = await open(page, size, "/line");
      const gap = (): Promise<number> =>
        page.evaluate(() => {
          const frame = document.querySelector("svg.map")?.getBoundingClientRect();
          const panel = document.querySelector("main.panel")?.getBoundingClientRect();
          return Math.round((panel?.top ?? 0) - (frame?.bottom ?? 0));
        });
      const heights: number[] = [];
      for (const snap of ["peek", "half"] as const) {
        await setSnap(page, snap);
        // The sheet animates; the frame already ends 8 px above where the sheet is going.
        await expect.poll(gap).toBe(8);
        const frame = await map.boundingBox();
        const line = await page.locator("svg.map polyline.map__line").boundingBox();
        if (frame === null || line === null) throw new Error("no layout");
        // The whole line is inside the visible area above the sheet.
        expect(line.y).toBeGreaterThanOrEqual(frame.y - 1);
        expect(line.y + line.height).toBeLessThanOrEqual(frame.y + frame.height + 1);
        heights.push(line.height);
      }
      // A taller visible area draws a taller line: peek > half.
      expect(heights[0]).toBeGreaterThan(heights[1] ?? Infinity);
      // A full sheet covers the map: the frame has no height left, and the map does not draw past the sheet's edge.
      await setSnap(page, "full");
      await expect
        .poll(() => page.locator("svg.map").evaluate((node) => node.getBoundingClientRect().height))
        .toBe(0);
    });
  });
}

test("The map on a wide screen keeps its label sizes and nothing scrolls sideways", async ({
  page,
}) => {
  await open(page, { width: 1280, height: 800 });
  expect(await screenFontPx(page, "svg.map .map__pill-text")).toBeCloseTo(12.5, 1);
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  expect(await screenFontPx(page, "svg.map text.map__label")).toBeCloseTo(11.5, 1);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBe(0);
});

async function pick(page: Page, name: string): Promise<void> {
  const box = page.getByRole("combobox", { name: "Search a place or station" });
  await box.fill(name);
  await box.press("Enter");
  await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
}

/**
 * True once the map is laid out for its current frame: it ends 8 px above the sheet and its pins carry that frame's
 * scale. 470 and 880 are `FIT_VIEW` in `projection.ts`.
 */
const laidOut = (page: Page) =>
  page.evaluate(() => {
    const svg = document.querySelector("svg.map");
    const pin = document.querySelector("svg.map circle.map__pin")?.parentElement;
    const panel = document.querySelector("main.panel")?.getBoundingClientRect();
    if (!svg || !pin || !panel) return false;
    const box = svg.getBoundingClientRect();
    if (box.height <= 0) return false;
    const expected = 1 / Math.min(box.width / 470, box.height / 880);
    const got = Number(/scale\(([\d.]+)\)/u.exec(pin.getAttribute("transform") ?? "")?.[1]);
    return Math.round(panel.top - box.bottom) === 8 && Math.abs(got / expected - 1) < 0.01;
  });

/** Every pill of the map in screen pixels. */
const pillBoxes = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("svg.map rect.map__pill")].map((node) => {
      const r = node.getBoundingClientRect();
      const text = node.parentElement?.querySelector("text")?.textContent ?? "";
      return { text, left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    }),
  );

for (const size of SIZES) {
  test(`A selected station is named with the two ends and no two names overlap at ${size.name}`, async ({
    page,
  }) => {
    await open(page, size);
    for (const name of ["Karwan Bazar", "Bangladesh Secretariat", "Pallabi", "Dhaka University"]) {
      await pick(page, name);
      for (const snap of ["peek", "half"] as const) {
        await setSnap(page, snap);
        await expect.poll(() => laidOut(page)).toBe(true);
        await expect
          .poll(async () => (await pillBoxes(page)).map((box) => box.text))
          .toContain(name);
        const boxes = await pillBoxes(page);
        // An end station's name gives way when the selected one needs its place.
        const allowed = new Set(["Uttara North", name, "Motijheel"]);
        expect(boxes.filter((box) => !allowed.has(box.text))).toEqual([]);
        if (name === "Karwan Bazar") expect(boxes.length).toBeGreaterThanOrEqual(2);
        await expect(page.locator("svg.map text.map__label")).toHaveCount(0);
        for (const [index, a] of boxes.entries()) {
          for (const b of boxes.slice(index + 1)) {
            const apart =
              a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
            expect(apart, `${a.text} and ${b.text} at ${snap}`).toBe(true);
          }
        }
      }
    }
  });

  test(`A zoomed map keeps its view when the sheet moves, and the fit button re-fits it at ${size.name}`, async ({
    page,
  }) => {
    const map = await open(page, size, "/line");
    await setSnap(page, "peek");
    await expect
      .poll(() => map.evaluate((node) => Math.round(node.getBoundingClientRect().height)))
      .toBeGreaterThanOrEqual(peekFrame(size.height));
    await page.getByRole("button", { name: "Zoom in", exact: true }).click();
    const zoomed = await map.getAttribute("viewBox");
    expect(zoomed).not.toBe("100 70 470 880");
    await setSnap(page, "half");
    expect(await map.getAttribute("viewBox")).toBe(zoomed);
    await page.getByRole("button", { name: "Show whole line", exact: true }).click();
    await expect(map).toHaveAttribute("viewBox", "100 70 470 880");
  });
}

test("A full sheet makes the map inert, and leaving full brings it back", async ({ page }) => {
  const map = await open(page, PHONE, "/line");
  const zoom = page.getByRole("button", { name: "Zoom in", exact: true });
  await expect(zoom).toBeVisible();
  await setSnap(page, "full");
  // Hidden, not just covered: no tab stop, no button, nothing for a screen reader.
  await expect(map).toBeHidden();
  await expect(zoom).toBeHidden();
  for (let press = 0; press < 14; press += 1) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.closest(".app__map") ?? null)).toBe(
      null,
    );
  }
  await setSnap(page, "half");
  await expect(map).toBeVisible();
  await expect(zoom).toBeVisible();
  await map.focus();
  await expect(map).toBeFocused();
});

test("A zoomed phone map paints nothing above its frame, under the header", async ({ page }) => {
  const map = await open(page, { width: 390, height: 844 });
  for (let step = 0; step < 4; step += 1) {
    await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  }
  const frame = await map.boundingBox();
  if (frame === null) throw new Error("no layout");
  const hits = await page.evaluate(
    ({ x, y }) => document.elementsFromPoint(x, y).some((node) => node.closest("svg.map") !== null),
    { x: 195, y: frame.y - 10 },
  );
  expect(hits, "the map paints above its frame").toBe(false);
  const inside = await page.evaluate(
    ({ x, y }) => document.elementsFromPoint(x, y).some((node) => node.closest("svg.map") !== null),
    { x: 195, y: frame.y + 10 },
  );
  expect(inside, "the map paints inside its frame").toBe(true);
});

test("In Windows contrast themes the line and the selected station use system colours and stay visible", async ({
  page,
}) => {
  await emulateMedia(page, { forcedColors: "active" });
  await open(page, PHONE);
  expect(await mediaMatches(page, "(forced-colors: active)")).toBe(true);
  // A picked station keeps the whole line drawn; a place's directions would show only the route.
  await placeSearch(page).fill("motijheel");
  await placeSearch(page).press("Enter");
  await expect(page.locator("svg.map circle.map__pin--hl")).toBeVisible();
  const style = (selector: string, properties: readonly string[]) =>
    page
      .locator(selector)
      .first()
      .evaluate(
        (node, names) =>
          Object.fromEntries(
            names.map((name) => [name, getComputedStyle(node).getPropertyValue(name)]),
          ),
        properties,
      );
  const line = await style("svg.map polyline.map__line", [
    "stroke",
    "stroke-width",
    "stroke-opacity",
    "opacity",
  ]);
  const casing = await style("svg.map polyline.map__casing", ["stroke"]);
  const pin = await style("svg.map circle.map__pin--hl", ["fill", "stroke"]);
  const ground = await style("svg.map rect.map__bg", ["fill"]);
  // A plain system colour, not the gradient (url(...)), drawn at a visible width and fully opaque.
  expect(line["stroke"]).toMatch(/^rgb/u);
  expect(Number.parseFloat(line["stroke-width"] ?? "0")).toBeGreaterThanOrEqual(4);
  expect(Number.parseFloat(line["stroke-opacity"] ?? "0")).toBe(1);
  expect(Number.parseFloat(line["opacity"] ?? "0")).toBe(1);
  expect(casing["stroke"]).toMatch(/^rgb/u);
  expect(pin["fill"]).toMatch(/^rgb/u);
  expect(line["stroke"]).not.toBe(casing["stroke"]);
  expect(line["stroke"]).not.toBe(ground["fill"]);
  expect(pin["fill"]).not.toBe(line["stroke"]);
  expect(pin["fill"]).not.toBe(ground["fill"]);
});

for (const size of [
  { name: "320 px", width: 320, height: 640 },
  { name: "1280 px", width: 1280, height: 800 },
]) {
  // The fixture scans the page each test leaves open; the tests above leave it in light.
  test(`The dark map with a selected station has no inline style of ours at ${size.name}`, async ({
    page,
  }) => {
    await emulateMedia(page, { colorScheme: "dark" });
    await open(page, size);
    await pick(page, "Karwan Bazar");
    // Google's own element (`.gmap`) sets inline styles; our marks inside it must not.
    expect(
      await page
        .locator(".app__map [style]:not(.gmap, .gmap *), .map__marks[style], .map__marks [style]")
        .count(),
    ).toBe(0);
  });
}

test("Show on map from a full sheet drops the sheet and focuses the map", async ({ page }) => {
  const map = await open(page, PHONE);
  await pick(page, "Karwan Bazar");
  await setSnap(page, "full");
  await expect(map).toBeHidden();
  await page.getByRole("button", { name: "Show on map", exact: true }).click();
  await expect(page.locator(".app")).toHaveAttribute("data-snap", "peek");
  await expect(map).toBeVisible();
  await expect(map).toBeFocused();
});

test("Focus in the map moves to the sheet grip when the sheet goes full", async ({ page }) => {
  const map = await open(page, PHONE, "/line");
  await setSnap(page, "half");
  await map.focus();
  await expect(map).toBeFocused();
  // A script click moves no focus: it is still in the map when the sheet reaches full.
  await page.locator(".panel__snap--up").evaluate((node) => {
    if (node instanceof HTMLElement) node.click();
  });
  await expect(page.locator(".app")).toHaveAttribute("data-snap", "full");
  const grip = page.locator(".panel__grip");
  await expect(grip).toBeFocused();
  await expect(grip).toBeVisible();
});

test("The focused map shows a focus ring that its clip does not cut", async ({ page }) => {
  const map = await open(page, PHONE);
  await map.focus();
  expect(await map.evaluate((node) => node.matches(":focus-visible"))).toBe(true);
  const ring = await map.evaluate((node) => {
    const style = getComputedStyle(node);
    return {
      width: Number.parseFloat(style.outlineWidth),
      offset: Number.parseFloat(style.outlineOffset),
      style: style.outlineStyle,
      clip: style.clipPath,
    };
  });
  expect(ring.style).toBe("solid");
  expect(ring.width).toBeGreaterThanOrEqual(2);
  // The clip starts at the border box, so the ring must end inside it.
  expect(ring.clip).toContain("inset(");
  expect(ring.offset + ring.width).toBeLessThanOrEqual(0);
});

test("Under reduced motion the full sheet hides the map at once", async ({ page }) => {
  await emulateMedia(page, { reducedMotion: "reduce" });
  const map = await open(page, PHONE, "/line");
  expect(await mediaMatches(page, "(prefers-reduced-motion: reduce)")).toBe(true);
  await setSnap(page, "full");
  await expect(map).toBeHidden();
  const delay = await page
    .locator(".app__map-frame")
    .evaluate((node) => getComputedStyle(node).transitionDelay);
  expect(Number.parseFloat(delay)).toBe(0);
});
