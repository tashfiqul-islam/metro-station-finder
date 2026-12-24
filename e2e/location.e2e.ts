import type { Locator, Page } from "@playwright/test";

import { isRecord } from "../scripts/lib/guards";
import {
  axeBuilder,
  emulateMedia,
  expect,
  mediaMatches,
  mapReady,
  screenReady,
  test,
  triggerReady,
} from "./fixtures";
import { linksAreTabbable } from "./keyboard";
import { MAPS_SCRIPT, installMapsStub, placeSearch, stubGeolocation } from "./maps-stub";
import type { MapsStub } from "./maps-stub";

/**
 * Marks drawn on the shell's map, wherever it draws them: in the schematic svg, or, once the walking route has loaded
 * Google and the base map is shown (planning#197), in the marks svg inside Google's overlay pane. Only one of the two
 * holds marks at a time, so a count is exact either way.
 */
const mapMarks = (page: Page, selector: string) => page.locator(`.line-map ${selector}`);

/**
 * METRO-113: "Use my location" and every location state, in the real build with the enforced CSP and the
 * fake geolocation seam. Synthetic coordinates near the public station coordinates only (23.87, 90.367 is near
 * Uttara North, the first station); no real device position and no real Google call.
 */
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

/** Lets finite animations (the notice rises in) end before axe measures colours. */
async function settle(page: Page): Promise<void> {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => null)),
    ),
  );
}

test.describe("use my location (METRO-113)", () => {
  // The fixture scans with axe when each test ends, and a notice has just risen in (opacity and offset): wait
  // for the finite animations so colours are not measured halfway through (seen in Firefox).
  test.afterEach(async ({ page }) => {
    await settle(page);
  });

  test("METRO-113 locating: a status with the looping mark and the handoff text, then the result", async ({
    page,
  }) => {
    await stubGeolocation(page, "pending");
    await open(page);
    await locate(page).click();
    const status = page.getByRole("status").filter({ hasText: "Finding your position" });
    await expect(status).toBeVisible();
    await expect(status).toContainText("This can take a few seconds indoors.");
    // One polite status for this concern, no control inside it, and the mark loops (the ping animates).
    expect(await status.getByRole("button").count()).toBe(0);
    const animation = await status
      .locator(".mark__ping")
      .first()
      .evaluate((node) => getComputedStyle(node).animationName);
    expect(animation).toBe("mark-ping-loop");
    // The button keeps its place in the order and says it is busy without leaving the tab order.
    await expect(locate(page)).toHaveAttribute("aria-disabled", "true");
    await expect(locate(page)).toHaveJSProperty("disabled", false);
    expect(await snap(page)).toBe("peek");
  });

  test("METRO-124 one press on Use my location starts the search while the station list is open", async ({
    page,
  }) => {
    await stubGeolocation(page, "pending");
    await open(page);
    await combo(page).fill("mir");
    await expect(combo(page)).toHaveAttribute("aria-expanded", "true");
    // No Escape first: the press itself blurs the input, and the list must not collapse under the pointer.
    await locate(page).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Finding your position" }),
    ).toBeVisible();
    await expect(locate(page)).toHaveAttribute("aria-disabled", "true");
    // The press is over: the list closed, as a blur always did.
    await expect(combo(page)).toHaveAttribute("aria-expanded", "false");
  });

  test("METRO-113 locating with reduced motion: the ping does not move", async ({ page }) => {
    await emulateMedia(page, { reducedMotion: "reduce" });
    await stubGeolocation(page, "pending");
    await open(page);
    expect(await mediaMatches(page, "(prefers-reduced-motion: reduce)")).toBe(true);
    await locate(page).click();
    const status = page.getByRole("status").filter({ hasText: "Finding your position" });
    const animation = await status
      .locator(".mark__ping")
      .first()
      .evaluate((node) => getComputedStyle(node).animationName);
    expect(animation).toBe("none");
  });

  test("METRO-113 a good fix: one result with focus on its heading, the pin and highlight, Also nearby, one walking route", async ({
    page,
  }) => {
    await stubGeolocation(page, NEAR_UTTARA_NORTH);
    const stub = await open(page);
    await locate(page).click();
    await expect(heading(page, "Uttara North")).toBeFocused();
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
    // METRO-114: a good fix asks for one walking route and shows it as an estimate.
    await stub.routed();
    await expect(page.locator(".dir-summary")).toContainText("15 min walk, about 1.2 km");
    await expect(page.getByText("The walking route is unavailable.")).toHaveCount(0);
    expect(await snap(page)).toBe("peek");
    // One result: a single article, no ticket.
    await expect(page.getByRole("article")).toHaveCount(1);
  });

  test("METRO-113 rough: the notice with the rounded size, no station, no pin, no highlight, focus on Try again", async ({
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

  test("METRO-113 rough, unknown accuracy: the variant without a size", async ({ page }) => {
    await stubGeolocation(page, { ...NEAR_UTTARA_NORTH, accuracy: -1 });
    await open(page);
    await locate(page).click();
    const notice = page.getByRole("group", {
      name: /could not say how precisely it found your position/u,
    });
    await expect(notice).toBeVisible();
    await expect(notice.getByRole("button", { name: "Try again" })).toBeFocused();
    await expect(page.locator(".result")).toHaveCount(0);
  });

  test("METRO-113 the METRO-103 rule is unchanged: a 100 m fix is good, never called rough", async ({
    page,
  }) => {
    await stubGeolocation(page, { ...NEAR_UTTARA_NORTH, accuracy: 100 });
    await open(page);
    await locate(page).click();
    await expect(heading(page, "Uttara North")).toBeFocused();
    await expect(mapMarks(page, ".map__me")).toHaveCount(1);
  });

  test("METRO-113 denied: the fixed copy, the search action focused, no Try again, no alert role", async ({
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
    // The search action is the only control: no Try again for a refusal.
    await expect(notice.getByRole("button")).toHaveCount(1);
    await expect(page.getByRole("alert")).toHaveCount(0);
    expect(await snap(page)).toBe("peek");
    // Activating it moves focus into the one search field (METRO-163).
    await search.click();
    await expect(placeSearch(page)).toBeFocused();
    // planning#355: the list opens in the floating search card, so typing leaves the sheet where it is.
    await page.keyboard.type("m");
    await expect(page.getByRole("listbox")).toBeVisible();
    expect(await snap(page)).toBe("peek");
  });

  test("METRO-113 a station picked while locating cancels it: the status goes and the late answer changes nothing", async ({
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

  test("METRO-113 unavailable or timeout: Try again first and focused, then it asks again", async ({
    page,
  }) => {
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

  test("METRO-113 an invalid position is the no-station state, with the fixed copy and focus on its heading", async ({
    page,
  }) => {
    await stubGeolocation(page, { lat: 200, lng: 0, accuracy: 10 });
    await open(page);
    await locate(page).click();
    await expect(heading(page, "Nearest station")).toBeFocused();
    await expect(page.getByText("No station could be found for that location.")).toBeVisible();
    await expect(mapMarks(page, ".map__pin--hl")).toHaveCount(0);
    await expect(mapMarks(page, ".map__me")).toHaveCount(0);
  });

  test("METRO-113 order A: a station picked after a location result replaces it everywhere", async ({
    page,
  }) => {
    await stubGeolocation(page, NEAR_UTTARA_NORTH);
    await open(page);
    await locate(page).click();
    await expect(heading(page, "Uttara North")).toBeFocused();
    // planning#355: over the directions view the search opens from the start field.
    await page.getByRole("button", { name: /change the start/u }).click();
    await combo(page).fill("farm");
    await combo(page).press("Enter");
    await expect(heading(page, "Farmgate")).toBeFocused();
    await expect(page.locator(".result")).toHaveCount(0);
    await expect(page.locator(".ticket")).toHaveCount(1);
    await expect(page.getByRole("article")).toHaveCount(1);
    await expect(mapMarks(page, ".map__pin--hl")).toHaveCount(1);
    await expect(mapMarks(page, ".map__me")).toHaveCount(0);
    await expect(page.getByRole("list", { name: /^Stations on MRT Line 6/u })).toContainText(
      "Farmgate, highlighted",
    );
    expect(await snap(page)).toBe("peek");
  });

  test("METRO-113 order B: a location fix after a pick replaces it everywhere", async ({
    page,
  }) => {
    await stubGeolocation(page, NEAR_UTTARA_NORTH);
    await open(page);
    await combo(page).fill("farm");
    await combo(page).press("Enter");
    await expect(heading(page, "Farmgate")).toBeFocused();
    await locate(page).click();
    await expect(heading(page, "Uttara North")).toBeFocused();
    await expect(page.locator(".ticket")).toHaveCount(0);
    await expect(page.locator(".result")).toHaveCount(1);
    await expect(page.getByRole("article")).toHaveCount(1);
    await expect(page.getByRole("list", { name: /^Stations on MRT Line 6/u })).toContainText(
      "Uttara North, highlighted",
    );
    await expect(mapMarks(page, ".map__pin--hl")).toHaveCount(1);
    await expect(mapMarks(page, ".map__me")).toHaveCount(1);
  });

  test("METRO-113 the position never leaves the device: no request of any kind follows a fix", async ({
    page,
    baseURL,
  }) => {
    // The listener is attached before the page loads, so every request is seen, the chunk loads included.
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
    // planning#353: the app asks for the Maps script (and our adapter chunk before it) when it opens.
    const script = page.waitForRequest(MAPS_SCRIPT);
    await page.goto("/");
    await screenReady(page);
    await expect(locate(page)).toBeVisible();
    await script;
    await stub.loaded();
    // planning#319: the palette trigger is a lazy chunk the launcher chunk loads once mounted (its script, stylesheet
    // and copy chunk); a slow WebKit run saw it requested after the press.
    await triggerReady(page);
    // Let the first load settle before the press: the chunks, including the two loaded after load and idle
    // (web-vitals and the service worker registration, which a slow run can see arrive after the press).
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
    // The only request a result may add is the mono font file its eyebrow draws with (same origin, a static file).
    // Our own web-vitals report (LCP is final at the first input) is allowed here and checked below: its keys are
    // the five fixed ones and it carries no position.
    const vitals = requests.slice(before).filter((r) => new URL(r.url).pathname === "/api/vitals");
    for (const report of vitals) {
      const body: unknown = JSON.parse(report.body);
      expect(isRecord(body)).toBe(true);
      expect(new Set(isRecord(body) ? Object.keys(body) : [])).toEqual(
        new Set(["id", "name", "navigationType", "rating", "value"]),
      );
    }
    // METRO-114: the fix asks Google for its walking route through the stubbed library call (the position is in no
    // request, checked below). Since planning#353 the Maps script and our adapter chunk (same origin, a static file)
    // loaded when the app opened, so the fix adds neither.
    const isAdapterChunk = (url: string): boolean =>
      url.startsWith(`${baseURL ?? ""}/assets/maps-`) && url.endsWith(".js");
    // Waiting for the route lets the request checks below cover the whole flow, from the fix to the route.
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
    // Not vacuous: the listener saw the page's own loads, and everything it saw carries no position.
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

  test("planning#355 keyboard order: Home first, then the directions card, the result link, then the map", async ({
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
    // Start from the Home link (the first stop of the page, before the result took focus) and walk on. Nearby on a
    // phone draws no Home link (its card takes the header's place), so the walk starts at the skip link there.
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
      // The map and its three buttons come last: the walk ends on "Show the route".
      expect(stops.at(-1)).toBe("Show the route");
      expect(stops.length - 1).toBeGreaterThan(openAt);
    }
  });

  // One test per state, theme and size (METRO-125): the six states in one test took 15 s alone and passed 30 s
  // on a loaded machine, so the test timed out although every state was fine. Each state still gets a fresh page.
  const AXE_STATES: readonly (readonly [string, Parameters<typeof stubGeolocation>[1]])[] = [
    ["locating", "pending"],
    ["denied", "denied"],
    ["unavailable", "unavailable"],
    ["rough", { ...NEAR_UTTARA_NORTH, accuracy: 25_000 }],
    ["rough-unknown", { ...NEAR_UTTARA_NORTH, accuracy: -1 }],
    ["result", NEAR_UTTARA_NORTH],
  ];
  for (const theme of ["light", "dark"] as const) {
    for (const size of [
      { width: 390, height: 844 },
      { width: 1280, height: 800 },
    ]) {
      for (const [name, answer] of AXE_STATES) {
        test(`METRO-113 the ${name} state passes axe in ${theme} at ${size.width} px`, async ({
          page,
        }) => {
          await page.setViewportSize(size);
          await open(page, theme);
          expect(await page.evaluate(() => document.documentElement.dataset["theme"])).toBe(theme);
          await page.evaluate((given) => {
            Object.defineProperty(navigator, "geolocation", {
              configurable: true,
              value: {
                getCurrentPosition: (
                  success: (position: unknown) => void,
                  failure: (error: unknown) => void,
                ) => {
                  if (given === "pending") return;
                  if (given === "denied" || given === "unavailable") {
                    failure({
                      code: given === "denied" ? 1 : 2,
                      PERMISSION_DENIED: 1,
                      POSITION_UNAVAILABLE: 2,
                      TIMEOUT: 3,
                    });
                    return;
                  }
                  success({
                    coords: {
                      latitude: given.lat,
                      longitude: given.lng,
                      accuracy: given.accuracy ?? 20,
                    },
                  });
                },
              },
            });
          }, answer);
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
          await settle(page);
          const violations = (await axeBuilder(page).analyze()).violations.map((v) => v.id);
          expect(violations, `${name} in ${theme}`).toEqual([]);
        });
      }
    }
  }
});
