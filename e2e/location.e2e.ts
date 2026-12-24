import type { Locator, Page } from "@playwright/test";

import { isRecord } from "../scripts/lib/guards";
import { axeBuilder, expect, mapReady, screenReady, test, triggerReady } from "./fixtures";
import { linksAreTabbable } from "./keyboard";
import { MAPS_SCRIPT, installMapsStub, placeSearch, stubGeolocation } from "./maps-stub";
import type { MapsStub } from "./maps-stub";

/** Marks on the map, in the schematic or in Google's overlay pane: only one of the two holds them at a time. */
const mapMarks = (page: Page, selector: string) => page.locator(`.line-map ${selector}`);

/** "Use my location" and every state it can end in. The point is near the public position of Uttara North. */
const NEAR_UTTARA_NORTH = { lat: 23.87, lng: 90.367 } as const;
const MAP_NAME = "Schematic map of MRT Line 6";

async function open(page: Page, saved?: "light" | "dark"): Promise<MapsStub> {
  if (saved !== undefined) {
    await page.addInitScript((value) => localStorage.setItem("msf:v1:theme", value), saved);
  }
  const stub = await installMapsStub(page);
  await page.goto("/");
  await screenReady(page);
  await mapReady(page);
  await expect(page.getByRole("application", { name: MAP_NAME, exact: true })).toBeVisible();
  await expect(locate(page)).toBeVisible();
  return stub;
}

const locate = (page: Page): Locator => page.locator("button.ns-locate");
const combo = (page: Page): Locator =>
  page.getByRole("combobox", { name: "Search a place or station" });
const heading = (page: Page, name: string): Locator =>
  page.getByRole("heading", { level: 2, name });
const snap = (page: Page): Promise<string | null> => page.locator(".app").getAttribute("data-snap");
const rough = (page: Page): Locator =>
  page.getByRole("group", { name: /found your position only roughly/u });
const unavailable = (page: Page): Locator =>
  page.getByRole("group", {
    name: "Your position could not be found. Search for a place instead.",
  });

test.describe("use my location", () => {
  test("While locating a polite status shows a looping mark, which reduced motion stops", async ({
    page,
  }) => {
    await stubGeolocation(page, "pending");
    await open(page);
    await locate(page).click();
    const status = page.getByRole("status").filter({ hasText: "Finding your position" });
    await expect(status).toBeVisible();
    await expect(status).toContainText("This can take a few seconds indoors.");
    expect(await status.getByRole("button").count()).toBe(0);
    const animation = () =>
      status
        .locator(".mark__ping")
        .first()
        .evaluate((node) => getComputedStyle(node).animationName);
    expect(await animation()).toBe("mark-ping-loop");
    // The button says it is busy without leaving the tab order.
    await expect(locate(page)).toHaveAttribute("aria-disabled", "true");
    await expect(locate(page)).toHaveJSProperty("disabled", false);
    expect(await snap(page)).toBe("peek");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(animation).toBe("none");
  });

  test("One press on Use my location starts the search while the station list is open", async ({
    page,
  }) => {
    await stubGeolocation(page, "pending");
    await open(page);
    await combo(page).fill("mir");
    await expect(combo(page)).toHaveAttribute("aria-expanded", "true");
    // The press itself blurs the input, and the list must not collapse under the pointer.
    await locate(page).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Finding your position" }),
    ).toBeVisible();
    await expect(locate(page)).toHaveAttribute("aria-disabled", "true");
    await expect(combo(page)).toHaveAttribute("aria-expanded", "false");
  });

  test("A good fix shows one result with its pin, its highlight, other stations and one walking route", async ({
    page,
  }) => {
    await stubGeolocation(page, NEAR_UTTARA_NORTH);
    const stub = await open(page);
    await locate(page).click();
    await expect(heading(page, "Uttara North")).toBeFocused();
    await expect(
      page.getByRole("button", { name: /^From: Your location, change the start$/u }),
    ).toBeVisible();
    await expect(page.locator(".line-map svg.map desc")).toContainText("Your position is shown.");
    await expect(page.locator(".dir-station .metric__about")).toContainText("Nearest");
    await expect(page.locator(".metric__about").first()).toBeVisible();
    await expect(page.locator(".result__fare")).toContainText("Single fare from this station");
    await expect(page.getByText(/^Fares as of: DTCA notice dated/u)).toBeVisible();
    const also = page.getByRole("region", { name: "Other stations nearby" });
    await expect(also.getByRole("listitem")).toHaveCount(2);
    await expect(also.getByRole("listitem").first()).toContainText("Uttara Center");
    await expect(page.getByRole("link", { name: /Open in Google Maps/u })).toHaveAttribute(
      "href",
      /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=Uttara\+North\+Metro\+Rail\+Station&destination_place_id=ChIJsSTh7GTDVTcRLQzIP_ssVPc&travelmode=walking$/u,
    );
    await expect(mapMarks(page, ".map__pin--hl")).toHaveCount(1);
    await expect(mapMarks(page, ".map__me")).toHaveCount(1);
    await stub.routed();
    await expect(page.locator(".dir-summary")).toContainText("15 min walk, about 1.2 km");
    await expect(page.getByText("The walking route is unavailable.")).toHaveCount(0);
    expect(await snap(page)).toBe("peek");
    await expect(page.getByRole("article")).toHaveCount(1);
  });

  test("A rough fix shows how rough it is, no station and no mark, with focus on Try again", async ({
    page,
  }) => {
    await stubGeolocation(page, { ...NEAR_UTTARA_NORTH, accuracy: 25_000 });
    await open(page);
    await locate(page).click();
    await expect(rough(page)).toContainText("with an error of about 25 km");
    await expect(rough(page).getByRole("button", { name: "Try again" })).toBeFocused();
    await expect(page.locator(".result")).toHaveCount(0);
    await expect(mapMarks(page, ".map__pin--hl")).toHaveCount(0);
    await expect(mapMarks(page, ".map__me")).toHaveCount(0);
    await expect(page.getByRole("alert")).toHaveCount(0);
    expect(await snap(page)).toBe("peek");
  });

  test("Denied location shows fixed copy with one action, which moves focus to the search field", async ({
    page,
  }) => {
    await stubGeolocation(page, "denied");
    await open(page);
    await locate(page).click();
    const notice = page.getByRole("group", {
      name: "Location is turned off. Search for a place instead.",
    });
    await expect(notice).toBeVisible();
    const search = notice.getByRole("button", { name: "Search for a place" });
    await expect(search).toBeFocused();
    await expect(notice.getByRole("button")).toHaveCount(1);
    await expect(page.getByRole("alert")).toHaveCount(0);
    expect(await snap(page)).toBe("peek");
    await search.click();
    await expect(placeSearch(page)).toBeFocused();
    // The list opens in the search card, so typing leaves the sheet where it is.
    await page.keyboard.type("m");
    await expect(page.getByRole("listbox")).toBeVisible();
    expect(await snap(page)).toBe("peek");
  });

  test("A station picked while locating cancels it, and the late answer changes nothing", async ({
    page,
  }) => {
    await stubGeolocation(page, "pending");
    await open(page);
    await locate(page).click();
    const status = page.getByRole("status").filter({ hasText: "Finding your position" });
    await expect(status).toBeVisible();
    await combo(page).fill("farm");
    await combo(page).press("Enter");
    await expect(heading(page, "Farmgate")).toBeFocused();
    await expect(page.getByText("Finding your position")).toHaveCount(0);
    // The old request now answers with a good fix.
    await page.evaluate(() => {
      const give: unknown = Reflect.get(window, "__answerLater");
      if (typeof give === "function") Reflect.apply(give, window, []);
    });
    await expect(heading(page, "Farmgate")).toBeFocused();
    await expect(page.locator(".result")).toHaveCount(0);
    await expect(mapMarks(page, ".map__me")).toHaveCount(0);
  });

  test("When no position is found, Try again takes focus and asks again", async ({ page }) => {
    await stubGeolocation(page, "unavailable");
    await open(page);
    await locate(page).click();
    const retry = unavailable(page).getByRole("button", { name: "Try again" });
    await expect(retry).toBeFocused();
    await expect(
      unavailable(page).getByRole("button", { name: "Search for a place" }),
    ).toBeVisible();
    // Switch the seam to a good answer for the second ask.
    await page.evaluate(() => {
      Object.defineProperty(navigator, "geolocation", {
        configurable: true,
        value: {
          getCurrentPosition: (success: (position: unknown) => void) =>
            success({ coords: { latitude: 23.87, longitude: 90.367, accuracy: 20 } }),
        },
      });
    });
    await retry.click();
    await expect(heading(page, "Uttara North")).toBeFocused();
    await expect(unavailable(page)).toHaveCount(0);
  });

  test("The position never leaves the device: no request of any kind follows a fix", async ({
    page,
    baseURL,
  }) => {
    // Attached before the page loads, so every request is seen.
    const requests: { url: string; headers: string; body: string }[] = [];
    page.on("request", (request) =>
      requests.push({
        url: request.url(),
        headers: JSON.stringify(request.headers()),
        body: request.postData() ?? "",
      }),
    );
    page.on("websocket", (socket) => requests.push({ url: socket.url(), headers: "", body: "" }));
    await stubGeolocation(page, NEAR_UTTARA_NORTH);
    const stub = await installMapsStub(page);
    await page.route("**/api/vitals", (route) => route.fulfill({ status: 204 }));
    // The app asks for the Maps script when it opens.
    const script = page.waitForRequest(MAPS_SCRIPT);
    await page.goto("/");
    await screenReady(page);
    await expect(locate(page)).toBeVisible();
    await script;
    await stub.loaded();
    // The palette trigger is a lazy chunk; a slow run can request it after the press.
    await triggerReady(page);
    // The first load settles before the press, the two chunks loaded after idle included.
    await expect
      .poll(
        () =>
          ["web-vitals-", "register-"].every((chunk) =>
            requests.some((r) => r.url.includes(chunk)),
          ),
        { timeout: 10_000 },
      )
      .toBe(true);
    const before = requests.length;
    await locate(page).click();
    await expect(heading(page, "Uttara North")).toBeFocused();
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    // A result may add only the mono font file it is drawn with. The web-vitals report may go too, and is checked: it
    // has five fixed keys and no position.
    const vitals = requests.slice(before).filter((r) => new URL(r.url).pathname === "/api/vitals");
    for (const report of vitals) {
      const body: unknown = JSON.parse(report.body);
      expect(isRecord(body)).toBe(true);
      expect(new Set(isRecord(body) ? Object.keys(body) : [])).toEqual(
        new Set(["id", "name", "navigationType", "rating", "value"]),
      );
    }
    // The route is asked through the stubbed library, and the Maps script and our adapter chunk loaded when the app
    // opened, so the fix adds neither.
    const isAdapterChunk = (url: string): boolean =>
      url.startsWith(`${baseURL ?? ""}/assets/maps-`) && url.endsWith(".js");
    // Waiting for the route makes the checks below cover the whole flow.
    await stub.routed();
    expect(
      requests.slice(before).filter((r) => r.url.startsWith("https://maps.googleapis.com/")),
    ).toEqual([]);
    expect(requests.slice(before).filter((r) => isAdapterChunk(r.url))).toEqual([]);
    const added = requests
      .slice(before)
      .filter((r) => !r.url.startsWith("https://maps.googleapis.com/"))
      .filter((r) => !isAdapterChunk(r.url))
      .filter((r) => new URL(r.url).pathname !== "/api/vitals")
      .filter(
        (r) =>
          !(r.url.startsWith(`${baseURL ?? ""}/`) && new URL(r.url).pathname.endsWith(".woff2")),
      );
    expect(added).toEqual([]);
    // Everything the listener saw, the page's own loads included, carries no position.
    expect(requests.length).toBeGreaterThan(5);
    const everything = requests.map((r) => `${r.url} ${r.headers} ${r.body}`).join("\n");
    for (const fragment of ["23.87", "90.367", "lat=", "lng=", "latitude", "longitude"]) {
      expect(everything).not.toContain(fragment);
    }
    expect(
      requests.every(
        (r) =>
          new URL(r.url).host === new URL(baseURL ?? "").host ||
          r.url.startsWith("https://maps.googleapis.com/"),
      ),
    ).toBe(true);
    const calls = await stub.calls();
    expect(calls.fetchFields).toEqual([]);
    expect(calls.routes).toHaveLength(1);
    expect(stub.blocked).toEqual([]);
  });

  test("Tab goes from the header to the directions card, the result's link, then the map", async ({
    page,
  }) => {
    await stubGeolocation(page, NEAR_UTTARA_NORTH);
    await open(page);
    // At rest the field comes before the one Use my location.
    await placeSearch(page).focus();
    await page.keyboard.press("Tab");
    await expect(locate(page)).toBeFocused();
    await locate(page).click();
    await expect(heading(page, "Uttara North")).toBeFocused();
    // Start from the Home link, or from the skip link where Nearby on a phone draws none.
    const brand = page.locator("a.brand");
    if (await brand.isVisible()) await brand.focus();
    else await page.locator(".skip-link").focus();
    const stops: string[] = ["Home"];
    for (let i = 0; i < 40; i += 1) {
      await page.keyboard.press("Tab");
      stops.push(
        await page.evaluate(() => {
          const el = document.activeElement;
          if (el === null) return "";
          return (
            el.getAttribute("aria-label") ||
            el.closest("label")?.textContent ||
            el.textContent ||
            el.tagName
          ).trim();
        }),
      );
      if (stops.at(-1) === "Show the route") break;
    }
    const index = (text: string | RegExp): number =>
      stops.findIndex((stop) => (typeof text === "string" ? stop === text : text.test(stop)));
    const startAt = index(/^From: Your location, change the start$/u);
    expect(startAt, "start field").toBeGreaterThan(-1);
    expect(index(/^To/u), "station field").toBeGreaterThan(startAt);
    expect(index("Close directions"), "close").toBeGreaterThan(startAt);
    expect(index(/^Walk/u), "Walk mode").toBeGreaterThan(index("Swap start and end"));
    // The search is not drawn over the directions view.
    expect(index("Search a place or station")).toBe(-1);
    if (await linksAreTabbable(page)) {
      const openAt = index(/^Open in Google Maps/u);
      expect(openAt, "Open in Google Maps").toBeGreaterThan(index(/^Walk/u));
      expect(stops.at(-1)).toBe("Show the route");
      expect(stops.length - 1).toBeGreaterThan(openAt);
    }
  });

  const STATES: readonly (readonly [string, Parameters<typeof stubGeolocation>[1]])[] = [
    ["locating", "pending"],
    ["denied", "denied"],
    ["unavailable", "unavailable"],
    ["rough", { ...NEAR_UTTARA_NORTH, accuracy: 25_000 }],
    ["rough with an unknown size", { ...NEAR_UTTARA_NORTH, accuracy: -1 }],
    ["result", NEAR_UTTARA_NORTH],
  ];
  for (const { theme, width } of [
    { theme: "dark", width: 390 },
    { theme: "light", width: 1280 },
  ] as const) {
    for (const [name, answer] of STATES) {
      test(`The ${name} state passes axe in ${theme} at ${width} px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        await stubGeolocation(page, answer);
        await open(page, theme);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await locate(page).click();
        if (name === "locating") {
          await expect(
            page.getByRole("status").filter({ hasText: "Finding your position" }),
          ).toBeVisible();
        } else if (name === "result") {
          await expect(heading(page, "Uttara North")).toBeFocused();
        } else {
          await expect(page.locator(".notice")).toBeVisible();
        }
        expect((await axeBuilder(page).analyze()).violations.map((v) => v.id)).toEqual([]);
      });
    }
  }
});
