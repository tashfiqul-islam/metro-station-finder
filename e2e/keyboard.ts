import { expect, type Page } from "@playwright/test";

import { triggerReady } from "./fixtures";

const LINKS = "a[href], area[href]";
const FOCUSABLE =
  "button, input:not([type=hidden]), select, textarea, summary, iframe, [contenteditable=''], [contenteditable='true'], [tabindex]";

export interface TabOptions {
  /** Exact number of interactive controls the page must have. A mismatch fails with instructions. */
  readonly expected: number;
  /** Replaces the built-in control selector. Only for proving the helper itself. */
  readonly selector?: string;
}

/** What the page reports about the element that holds focus. */
interface FocusReport {
  readonly index: number;
  readonly focusVisible: boolean;
  /** Outline or box-shadow differs from the same control unfocused. */
  readonly indicatorChanged: boolean;
  /** Of five sample points inside the visible part, how many hit the focused element or a descendant. */
  readonly unobscuredPoints: number;
  /** The first element hit in place of the control (`tag.class.class`), or "nothing" when every point hit it. */
  readonly coveredBy: string;
  /** The focused control as `tag.class.class`, for failure messages. */
  readonly control: string;
  /** The focused control computes to `pointer-events: none`. */
  readonly pointerTransparent: boolean;
  /** It is the line map's keyboard stop (`svg.map[role="application"]`), the one control allowed to be so. */
  readonly mapStop: boolean;
  readonly samplePoints: number;
  /** Part of the control lies inside the viewport. */
  readonly partlyVisible: boolean;
  readonly geometry: string;
}

const STYLE_KEYS = ["outlineStyle", "outlineWidth", "outlineColor", "boxShadow"] as const;

/** How often a control in view may still be measured as covered before the Tab walk reports it. */
const COVERED_POLLS = 3;

/**
 * Whether this browser Tabs onto a link. Safari does not by default (its "Press Tab to highlight each item"
 * is off), so this is measured in a throwaway page, never assumed.
 */
export async function linksAreTabbable(page: Page): Promise<boolean> {
  const probe = await page.context().newPage();
  try {
    await probe.setContent("<!doctype html><title>probe</title><a href='#probe'>link</a>");
    await probe.bringToFront();
    await probe.keyboard.press("Tab");
    return await probe.evaluate(() => document.activeElement?.tagName === "A");
  } finally {
    await probe.close();
    // WebKit on Linux draws no frames for a page left in the background, which stalls the app's frame-paced work.
    await page.bringToFront();
  }
}

/**
 * Presses Tab through the page and checks every interactive control in DOM order: Tab reaches it (WCAG 2.1.1),
 * it shows a `:focus-visible` indicator that differs from its unfocused look (2.4.7), and nothing covers it
 * (2.4.11, stricter: five sample points of its visible part must all hit it). It must be at least partly in the
 * viewport, and there must be no keyboard trap; a single control can only be checked for a cancelled Tab.
 * DOM order stands in for tab order, so a positive `tabindex` is rejected. Links count only where this browser
 * Tabs to them.
 */
export async function expectTabReachesEveryControl(
  page: Page,
  { expected, selector }: TabOptions,
): Promise<number> {
  const linksTabbable = await linksAreTabbable(page);
  const count = await page.evaluate(
    ({ query, keys }) => {
      const controls = [...document.querySelectorAll<HTMLElement>(query)].filter((element) => {
        const style = getComputedStyle(element);
        return (
          !element.matches(":disabled") &&
          element.tabIndex >= 0 &&
          style.visibility !== "hidden" &&
          style.display !== "none" &&
          element.getClientRects().length > 0
        );
      });
      controls.forEach((element, index) => {
        element.setAttribute("data-tab-index", String(index));
        const style = getComputedStyle(element);
        element.setAttribute("data-tab-unfocused", JSON.stringify(keys.map((key) => style[key])));
      });
      return controls.length;
    },
    {
      query: selector ?? (linksTabbable ? `${LINKS}, ${FOCUSABLE}` : FOCUSABLE),
      keys: STYLE_KEYS,
    },
  );
  expect(
    count,
    `interactive controls changed: found ${count}, pinned ${expected}. Set expected to ${count} and add ARIA snapshot and keyboard cases for the new controls`,
  ).toBe(expected);
  expect(
    await page.evaluate(
      () => document.querySelectorAll("[tabindex]:not([tabindex='0'], [tabindex^='-'])").length,
    ),
    "positive tabindex changes tab order",
  ).toBe(0);

  await page.evaluate(() => {
    window.addEventListener("keydown", (event) => {
      if (event.key === "Tab" && event.defaultPrevented) {
        document.documentElement.setAttribute("data-tab-prevented", "");
      }
    });
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    // Focus a throwaway first element, so Tab starts from the top whatever was clicked or focused before.
    const probe = document.createElement("span");
    probe.tabIndex = -1;
    document.body.prepend(probe);
    probe.focus();
    probe.blur();
    probe.remove();
  });
  for (let position = 0; position < count; position += 1) {
    await page.keyboard.press("Tab");
    const measure = () =>
      page.evaluate((keys): FocusReport | null => {
        const element = document.activeElement;
        // An SVG element can be a tab stop too (the line map).
        const focusable = element instanceof HTMLElement || element instanceof SVGElement;
        if (!focusable || !element.hasAttribute("data-tab-index")) {
          return null;
        }
        const rect = element.getBoundingClientRect();
        const left = Math.max(rect.left, 0);
        const top = Math.max(rect.top, 0);
        const right = Math.min(rect.right, innerWidth);
        const bottom = Math.min(rect.bottom, innerHeight);
        const partlyVisible = right > left && bottom > top;
        const points: readonly (readonly [number, number])[] = [
          [0.5, 0.5],
          [0.25, 0.5],
          [0.75, 0.5],
          [0.5, 0.25],
          [0.5, 0.75],
        ];
        // Hit testing skips an element that takes no pointer events (the map's overlay), so it takes them for this
        // measurement only: whatever covers it is still found.
        const transparent = getComputedStyle(element).pointerEvents === "none";
        if (transparent) element.style.setProperty("pointer-events", "auto");
        // The first element found in place of the control, named by tag and classes, for the failure message.
        let coveredBy = "nothing";
        const hits = partlyVisible
          ? points.filter(([x, y]) => {
              const hit = document.elementFromPoint(
                left + (right - left) * x,
                top + (bottom - top) * y,
              );
              const own = hit !== null && element.contains(hit);
              if (!own && coveredBy === "nothing") {
                coveredBy =
                  hit === null
                    ? "no element"
                    : [hit.tagName.toLowerCase(), ...hit.classList].join(".");
              }
              return own;
            }).length
          : 0;
        if (transparent) element.style.removeProperty("pointer-events");
        const style = getComputedStyle(element);
        return {
          index: Number(element.getAttribute("data-tab-index")),
          focusVisible: element.matches(":focus-visible"),
          indicatorChanged:
            JSON.stringify(keys.map((key) => style[key])) !==
            element.getAttribute("data-tab-unfocused"),
          unobscuredPoints: hits,
          coveredBy,
          control: [element.tagName.toLowerCase(), ...element.classList].join("."),
          pointerTransparent: transparent,
          mapStop: element.matches('svg.map[role="application"]'),
          samplePoints: points.length,
          partlyVisible,
          geometry: `top ${Math.round(rect.top)}, height ${Math.round(rect.height)}, viewport ${innerHeight}, scrollY ${Math.round(scrollY)}`,
        };
      }, STYLE_KEYS);
    // Some engines scroll a focused control into view asynchronously, and the app's own scroll into the panel runs a
    // frame after the focus event, so measure again for up to 2 s. A control in view but covered gets only a few
    // more measurements, so one that stays covered still fails. The poll's own timeout is ignored, because the
    // assertions below report it; an error from the measurement itself is rethrown.
    let covered = 0;
    const settled = (measured: FocusReport | null): boolean => {
      if (measured === null) return true;
      if (!measured.partlyVisible) return false;
      if (measured.unobscuredPoints === measured.samplePoints) return true;
      covered += 1;
      return covered > COVERED_POLLS;
    };
    let report = await measure();
    if (!settled(report)) {
      let measureFailed = false;
      try {
        await expect
          .poll(
            async () => {
              try {
                report = await measure();
              } catch (error) {
                measureFailed = true;
                throw error;
              }
              return settled(report);
            },
            { timeout: 2000, intervals: [50] },
          )
          .toBe(true);
      } catch (error) {
        if (measureFailed) throw error;
      }
    }
    const label = `Tab press ${position + 1} of ${count}`;
    expect(report, `${label} focuses a control`).not.toBeNull();
    expect(report?.index, `${label} reaches control ${position} in order`).toBe(position);
    expect(report?.focusVisible, `control ${position} matches :focus-visible`).toBe(true);
    expect(report?.indicatorChanged, `control ${position} draws a focus indicator`).toBe(true);
    expect(
      report?.partlyVisible,
      `control ${position} is scrolled into view (${report?.geometry ?? "no report"})`,
    ).toBe(true);
    expect(
      report?.unobscuredPoints,
      `control ${position} (${report?.control ?? "no report"}) is not covered (first covering element: ${report?.coveredBy ?? "no report"})`,
    ).toBe(report?.samplePoints);
    // A focused control must take pointer events. The one exception is the line map's keyboard stop: drag, wheel and
    // pinch must pass through it to Google's map.
    expect(
      report?.pointerTransparent === true && !report.mapStop,
      `control ${position} takes pointer events (only the map's keyboard stop may not)`,
    ).toBe(false);
  }

  if (count === 0) {
    await page.keyboard.press("Tab");
    expect(
      await page.evaluate(() => {
        const active = document.activeElement;
        return active === null || active === document.body || active === document.documentElement;
      }),
      "Tab focuses nothing in a page without controls",
    ).toBe(true);
  } else if (count > 1) {
    // A trap cancels Tab, so check that Shift+Tab moves back and that no Tab was cancelled. Firefox keeps focus on
    // the last control at the end of the page, so "focus stayed" alone does not show a trap.
    await page.keyboard.press("Shift+Tab");
    expect(
      await page.evaluate(() => Number(document.activeElement?.getAttribute("data-tab-index"))),
      "Shift+Tab from the last control reaches the previous control (keyboard trap)",
    ).toBe(count - 2);
    await page.keyboard.press("Tab");
  }
  expect(
    await page.evaluate(() => document.documentElement.hasAttribute("data-tab-prevented")),
    "Tab was cancelled by the page (keyboard trap)",
  ).toBe(false);
  return count;
}

/**
 * The shell's own tab stops: the skip link, the Home link and the tabs where this browser Tabs to links, the search and
 * theme buttons, the three sheet controls below 768 px, and after the panel the map and its three buttons.
 */
export async function shellStops(page: Page): Promise<number> {
  const tabs = page.getByRole("navigation", { name: "Sections" }).getByRole("link");
  await expect(tabs.first()).toBeVisible();
  await triggerReady(page);
  await expect(page.getByRole("button", { name: "Search stations and actions" })).toBeVisible();
  const links = (await linksAreTabbable(page)) ? 2 + (await tabs.count()) : 0;
  const narrow = (await page.evaluate(() => window.innerWidth)) < 768;
  return links + 2 + (narrow ? 3 : 0) + 4;
}
