import { parseErrorEnvelope, parseWebVitalPayload } from "../packages/contracts/src/index.ts";
import { expect, screenReady, test } from "./fixtures";
import { expectNoCoordinateInApi, installMapsStub, trackApiRequests } from "./maps-stub";

/** What each engine reports, sorted: Firefox and WebKit have no layout-shift entries, so no CLS. */
const EXPECTED = {
  chromium: ["CLS", "INP", "LCP"],
  firefox: ["INP", "LCP"],
  webkit: ["INP", "LCP"],
} as const;

/** A page whose route keeps this query in the URL. A station or a fare with both ends has a page of its own instead. */
const PAGE = "/fare?from=uttara-north";

test.describe("real-user web vitals beacon", () => {
  test("The built app sends contract-valid, position-free beacons to /api/vitals and the Worker accepts them", async ({
    page,
    browserName,
  }) => {
    const apiRequests = trackApiRequests(page);
    const beacons: {
      method: string;
      type: string;
      body: string;
      url: string;
      referer: string | undefined;
      origin: string | undefined;
    }[] = [];
    const statuses: number[] = [];
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/vitals") {
        beacons.push({
          method: request.method(),
          type: request.headers()["content-type"] ?? "",
          body: request.postData() ?? "",
          url: request.url(),
          referer: request.headers()["referer"],
          origin: request.headers()["origin"],
        });
      }
    });
    page.on("response", (response) => {
      if (new URL(response.url()).pathname === "/api/vitals") statuses.push(response.status());
    });
    await installMapsStub(page);
    // web-vitals is a lazy chunk loaded once the page is idle: wait for it, then two frames for its observers to
    // register. A page already hidden when the library starts would drop every earlier entry.
    const chunk = page.waitForResponse((response) =>
      /\/assets\/web-vitals-[\w-]+\.js$/u.test(new URL(response.url()).pathname),
    );
    // A query string on the page's URL must not travel to the beacon, in the URL, the body or anywhere.
    await page.goto(PAGE);
    await screenReady(page);
    await expect(
      page.getByRole("heading", { level: 1, name: "Route and fare", exact: true }),
    ).toBeVisible();
    expect((await chunk).status()).toBe(200);
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }),
    );
    // LCP is final at the first input; CLS and INP are reported when the page is hidden. web-vitals handles the click
    // in an idle callback that no test can wait for, so a first hide may come before it and miss INP. The second hide
    // reports it then; an unchanged value is never sent twice. The entry must be this click's own, not an earlier one.
    const beforeClick = await page.evaluate(() => performance.now());
    await page.mouse.click(5, 5);
    const firstInputStart = await page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          // "first-input" is dispatched for the first input whatever its duration (an "event" entry is
          // dropped when the click is faster than the duration threshold), and web-vitals observes it too.
          const observer = new PerformanceObserver((list) => {
            observer.disconnect();
            resolve(list.getEntries()[0]?.startTime ?? -1);
          });
          observer.observe({ type: "first-input", buffered: true });
        }),
    );
    expect(firstInputStart, "the first-input entry is the click's").toBeGreaterThanOrEqual(
      beforeClick,
    );
    await page.evaluate(() => {
      for (const state of ["hidden", "visible", "hidden"]) {
        Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
        document.dispatchEvent(new Event("visibilitychange"));
      }
    });
    // A beacon that is not a contract payload shows up by name, not as a poll timeout.
    const sentNames = (): string[] =>
      beacons
        .map((beacon) => {
          try {
            return parseWebVitalPayload(JSON.parse(beacon.body)).name;
          } catch {
            return "NOT-A-CONTRACT-PAYLOAD";
          }
        })
        .toSorted();
    const expectedNames = [...EXPECTED[browserName]];
    await expect.poll(sentNames, { message: "the expected beacons" }).toEqual(expectedNames);
    // Both counts are read live on every poll: a beacon may still be in flight.
    await expect
      .poll(() => statuses.length === beacons.length, { message: "every beacon answered" })
      .toBe(true);
    // web-vitals gives no signal that nothing more will be sent, so read the set again after two painted frames.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }),
    );
    expect(sentNames()).toEqual(expectedNames);
    // The Worker accepts only the page's own Origin, so every beacon must carry it.
    expect(beacons.map((beacon) => beacon.origin)).toEqual(
      beacons.map((beacon) => new URL(beacon.url).origin),
    );
    expect(statuses).toEqual(beacons.map(() => 204));

    for (const beacon of beacons) {
      expect(beacon.method).toBe("POST");
      expect(new URL(beacon.url).search).toBe("");
      // The page URL (with its query string) must not travel in the Referer header either.
      expect(beacon.referer).toBeUndefined();
      expect(beacon.type).toContain("application/json");
      const parsed = parseWebVitalPayload(JSON.parse(beacon.body));
      expect(Object.keys(parsed).toSorted()).toEqual([
        "id",
        "name",
        "navigationType",
        "rating",
        "value",
      ]);
      // web-vitals 6 ids are v6-<13-digit ms timestamp>-<13-digit random>: nothing else can ride in the id.
      expect(parsed.id).toMatch(/^v6-\d{13}-\d{13}$/u);
      for (const fragment of ["lat", "lng", "uttara", "from=", "?", "http"]) {
        expect(beacon.body, fragment).not.toContain(fragment);
      }
    }
    // A same-origin request with the default referrer policy does show the Referer here, so its absence above counts.
    await page.route("**/api/referer-control", (route) =>
      route.fulfill({ status: 200, body: "{}" }),
    );
    const [control] = await Promise.all([
      page.waitForRequest("**/api/referer-control"),
      page.evaluate(() => fetch("/api/referer-control").then((response) => response.status)),
    ]);
    expect(control.headers()["referer"]).toContain(PAGE);
    expect(apiRequests.some((request) => request.url.endsWith("/api/vitals"))).toBe(true);
    await expectNoCoordinateInApi(page, apiRequests);
  });

  test("The Worker rejects a non-contract beacon with the fixed envelope and a wrong method with 405", async ({
    request,
    baseURL,
  }) => {
    // A same-origin Origin, as the page sends, so the body check is reached.
    const rejected = await request.post("/api/vitals", {
      headers: { origin: new URL(baseURL ?? "").origin },
      data: {
        name: "LCP",
        value: 1,
        rating: "good",
        navigationType: "navigate",
        id: "abcdef",
        lat: 23.87,
      },
    });
    expect(rejected.status()).toBe(400);
    expect(parseErrorEnvelope(await rejected.json()).error.code).toBe("invalid_payload");
    const wrongMethod = await request.get("/api/vitals");
    expect(wrongMethod.status()).toBe(405);
    expect(wrongMethod.headers()["allow"]).toBe("POST");
    expect(parseErrorEnvelope(await wrongMethod.json()).error.code).toBe("method_not_allowed");
  });
});
