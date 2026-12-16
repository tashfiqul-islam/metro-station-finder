import { parseErrorEnvelope, parseWebVitalPayload } from "../packages/contracts/src/index.ts";
import { expect, screenReady, test } from "./fixtures";
import { expectNoCoordinateInApi, installMapsStub, trackApiRequests } from "./maps-stub";

/**
 * What each engine reports, sorted, for one click and then a hide, a show and a hide: Firefox and WebKit have no
 * CLS (layout-shift).
 */
const EXPECTED = {
  chromium: ["CLS", "INP", "LCP"],
  firefox: ["INP", "LCP"],
  webkit: ["INP", "LCP"],
} as const;

/**
 * A page whose route takes this query (planning#190), so the app never drops it from the URL. Not a station's, nor a
 * fare with both ends: those old query links become their own pages, `/station/<id>` (planning#305) and
 * `/fare/<from>/<to>` (planning#306), at once. One end keeps the query form.
 */
const PAGE = "/fare?from=uttara-north";

test.describe("real-user web vitals beacon (METRO-44)", () => {
  test("METRO-44 the built app sends contract-valid, position-free beacons to /api/vitals and the Worker accepts them", async ({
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
    // A query string on the page URL must not travel to the beacon, in the URL, the body or anywhere.
    // web-vitals is a lazy chunk loaded once the page is idle (METRO-104): wait for it, then two frames for
    // the observers to register, before the input and the simulated hide. A page already hidden when the
    // library starts would drop every earlier entry, which no real visit does.
    const chunk = page.waitForResponse((response) =>
      /\/assets\/web-vitals-[\w-]+\.js$/u.test(new URL(response.url()).pathname),
    );
    // planning#295: a query the route takes, so the URL keeps it for the whole visit. A query restored outside the
    // app on `/` (which takes none) was dropped again by any later render of the routes (METRO-169), and the control
    // below then failed.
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
    // LCP is final at the first input, CLS and INP are reported when the page is hidden. web-vitals reports a
    // metric again on a later hide only when its value changed (an unchanged value is dropped by its
    // bindReporter). Click once, wait until the page has recorded that interaction, then switch away, back
    // and away again in one task, and wait for the exact set: a missing metric or a duplicate keeps the poll red.
    //
    // Why two hides (planning#295). web-vitals handles the click's entry in an idle callback. A hide that comes
    // first reports INP before that callback has run, so it has no INP yet; the callback then runs during the
    // same hide and records the click, but reports only at the next hide (Repo-verified, onINP.ts,
    // whenIdleOrHidden.ts, getVisibilityWatcher.ts). No wait in the test can order itself after that callback:
    // Chromium moves an idle callback to the back of the queue while input or rendering work is pending
    // (Web-verified, SchedulerIdleTask in scripted_idle_task_controller.cc on main, read 2026-12-16:
    // https://chromium.googlesource.com/chromium/src/+/main/third_party/blink/renderer/core/scheduler/scripted_idle_task_controller.cc).
    // Inferred: that is how one hide lost INP in run 49662877364
    // (https://github.com/tashfiqul-islam/metro-station-finder/actions/runs/49662877364): the trace attached to
    // that failure is another test's, and a local repro that delays the app's idle callbacks after the click
    // gives the same set. The second hide reports INP if the first missed it. Within one task nothing new is
    // recorded between the hides, so CLS and INP cannot change and none is sent twice. A real visit that
    // switches tabs twice does the same.
    // The page's first-input slot must be the click's: the page clock is read just before the click and the
    // entry must start at or after it. A fixture or an earlier input that took the slot would make the wait
    // resolve on the wrong entry, so the assertion fails the test instead of letting it become a no-op.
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
    // Both counts are read live on every poll: a snapshot of the sent count goes stale when a beacon is
    // still in flight (METRO-135). The set is settled once every sent beacon has a response.
    await expect
      .poll(() => statuses.length === beacons.length, { message: "every beacon answered" })
      .toBe(true);
    // No airtight "nothing more will be sent" signal exists: web-vitals exposes none. What this proves is
    // that two painted frames after the answers, with the page switched away twice, the set is still exactly the
    // expected one and every beacon is still answered.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }),
    );
    expect(sentNames()).toEqual(expectedNames);
    // planning#264: the Worker accepts only the page's own Origin, so every beacon must carry it.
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
      for (const fragment of ["lat", "lng", "uttara", "station=", "?", "http"]) {
        expect(beacon.body, fragment).not.toContain(fragment);
      }
    }
    // Control: a same-origin request with the default referrer policy DOES show the Referer in this harness,
    // so the absence asserted above is not vacuous.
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

  test("METRO-44 the Worker rejects a non-contract beacon with the fixed envelope and a wrong method with 405", async ({
    request,
    baseURL,
  }) => {
    // A same-origin Origin, as the page sends, so the body check is reached (planning#264).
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
