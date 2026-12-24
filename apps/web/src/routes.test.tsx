import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { sheetsApplied } from "./route-screens";
import {
  defineRoute,
  matchRoute,
  parseSearch,
  routes,
  stationEndParam,
  stationParam,
} from "./routes";
import type { ParamValues, RouteTable, ScreenProps } from "./routes";

afterEach(cleanup);

const load = () => Promise.resolve({ default: () => null });
const table: RouteTable = [
  defineRoute({ path: "/", title: "Home", params: {}, load }),
  defineRoute({ path: "/line", title: "Line", params: {}, load }),
];

test("the app's route table has Nearby at the root, then Route and fare, Line, Settings, Station detail and Terms and privacy, the last two no tab", () => {
  expect(routes.map(({ path }) => path)).toEqual([
    "/",
    "/fare",
    "/line",
    "/settings",
    "/station",
    "/terms",
  ]);
  expect(routes.map(({ nav }) => nav?.label)).toEqual([
    "Nearby",
    "Fare",
    "Line",
    "Settings",
    undefined,
    undefined,
  ]);
});

test("a path picks its own route, with or without a trailing slash", () => {
  expect(matchRoute(table, "/line")).toBe(table[1]);
  expect(matchRoute(table, "/line/")).toBe(table[1]);
  expect(matchRoute(table, "/")).toBe(table[0]);
});

test("an unknown path keeps the first route, as before the table", () => {
  expect(matchRoute(table, "/stations/nowhere")).toBe(table[0]);
  expect(matchRoute(table, "/line/extra")).toBe(table[0]);
});

const spec = { from: stationParam, to: stationParam };

test("a query of known station ids parses to typed values", () => {
  expect(parseSearch(spec, "?from=mirpur-11")).toEqual({ from: "mirpur-11" });
  expect(parseSearch(spec, "?from=mirpur-11&to=uttara-north")).toEqual({
    from: "mirpur-11",
    to: "uttara-north",
  });
  expect(parseSearch(spec, "")).toEqual({});
});

test("an unknown name, a repeated name, a refused value or a position-like value is refused", () => {
  for (const search of [
    "?at=mirpur-11",
    "?from=mirpur-11&from=pallabi",
    "?from=Sample%20Town",
    "?from=12.34%2C56.78",
    "?toString=x",
    // Slug-shaped, but not a station on the line: a street-like name and a coordinate run.
    "?from=gulshan-avenue-road",
    "?from=23-8712-90-3671",
  ])
    expect(parseSearch(spec, search), search).toBeNull();
  // A value no param refuses on its own is still refused when it looks like a position.
  expect(parseSearch({ any: (raw: string) => raw }, "?any=12.3")).toBeNull();
  expect(parseSearch({ any: (raw: string) => raw }, "?any=word")).toEqual({ any: "word" });
});

test("a defined route accepts only its own query and hands its screen typed params", async () => {
  const seen: unknown[] = [];
  const route = defineRoute({
    path: "/x",
    title: "X",
    params: spec,
    load: () =>
      Promise.resolve({
        default: ({ params }: ScreenProps<ParamValues<typeof spec>>) => {
          seen.push(params);
          return null;
        },
      }),
  });
  expect(route.accepts("?from=pallabi")).toBe(true);
  expect(route.accepts("?from=1.5")).toBe(false);
  const { default: Screen } = await route.load();
  render(<Screen search="?from=pallabi" />);
  render(<Screen search="?nope=1" />);
  expect(seen).toEqual([{ from: "pallabi" }, {}]);
});

test("the app's routes each have a title; Nearby's is the page's first title", () => {
  expect(routes.map(({ title }) => title)).toEqual([
    "Nearest Metro station",
    "Route and fare",
    "Line 6",
    "Settings",
    "Station",
    "Terms and privacy",
  ]);
  expect(routes[0].accepts("")).toBe(true);
  expect(routes[0].accepts("?from=pallabi")).toBe(false);
});

test("only Nearby lets a map interaction load Google; a route that leaves the flag out never does", () => {
  expect(routes.filter((route) => route.mapLoadsGoogle === true).map(({ path }) => path)).toEqual([
    "/",
  ]);
  const plain = defineRoute({
    path: "/plain",
    title: "Plain",
    params: {},
    load: () => Promise.resolve({ default: () => null }),
  });
  expect(plain).not.toHaveProperty("mapLoadsGoogle");
});

test("Route and fare is the Fare tab and takes only station ids", () => {
  const fare = routes[1];
  expect(fare?.nav?.label).toBe("Fare");
  expect(fare?.accepts("?from=pallabi&to=farmgate")).toBe(true);
  expect(fare?.accepts("?from=pallabi")).toBe(true);
  expect(fare?.accepts("?to=12.3%2C45.6")).toBe(false);
  expect(fare?.accepts("?via=pallabi")).toBe(false);
});

test("a slug that names no station is an unknown end, so the valid end stays; other text is still refused", () => {
  expect(
    parseSearch({ from: stationEndParam, to: stationEndParam }, "?from=bogus&to=farmgate"),
  ).toEqual({
    from: "unknown",
    to: "farmgate",
  });
  const fare = routes[1];
  expect(fare?.accepts("?from=bogus&to=farmgate")).toBe(true);
  // Free text is not id-shaped and position-like values are refused before parsing, so the whole query is refused.
  expect(fare?.accepts("?from=Sample%20Town&to=farmgate")).toBe(false);
  expect(fare?.accepts("?from=23-8712-90-3671&to=farmgate")).toBe(false);
  expect(fare?.accepts("?from=12.3%2C45.6")).toBe(false);
});

test("a digit-only slug is id-shaped but names no station and may carry a number, so it is refused", () => {
  // `looksLikePosition` needs a separator between digits; a bare run of digits passes it and `isStationId`.
  expect(stationEndParam("238712903671")).toBeNull();
  expect(stationEndParam("23-8712")).toBeNull();
  expect(stationEndParam("mirpur-99")).toBe("unknown");
  expect(routes[1]?.accepts("?from=238712903671&to=farmgate")).toBe(false);
});

test("Station detail takes one station id and nothing else; an id-shaped slug the line lacks is 'unknown'", () => {
  const station = routes.find(({ path }) => path === "/station");
  expect(station?.nav).toBeUndefined();
  expect(station?.accepts("")).toBe(true);
  expect(station?.accepts("?station=farmgate")).toBe(true);
  expect(station?.accepts("?station=nowhere")).toBe(true);
  expect(station?.accepts("?station=12345")).toBe(false);
  expect(station?.accepts("?station=12.3%2C45.6")).toBe(false);
  expect(station?.accepts("?from=farmgate")).toBe(false);
});

/** A stylesheet link with the given `sheet`, as a test fake: happy-dom loads no CSS. */
function linkWith(sheet: object | null): HTMLLinkElement {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  Object.defineProperty(link, "sheet", { configurable: true, value: sheet });
  document.head.append(link);
  return link;
}

/** Whether the promise has settled after two animation frames, by which the page's own work has run. */
async function settledYet(promise: Promise<unknown>): Promise<boolean> {
  let settled = false;
  void promise.then(() => {
    settled = true;
    return settled;
  });
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
  return settled;
}

test("a screen's load waits until every loaded sheet applies, as WebKit holds one back while another sheet loads", async () => {
  // Loaded (it has a sheet) but not applied: not in `document.styleSheets`.
  const loaded = linkWith({});
  const style = document.createElement("style");
  document.head.append(style);
  try {
    const loading = table[0].load();
    expect(await settledYet(loading)).toBe(false);
    // Applied: its sheet is now one the document lists.
    Object.defineProperty(loaded, "sheet", { configurable: true, value: style.sheet });
    expect([...document.styleSheets]).toContain(style.sheet);
    expect(await settledYet(loading)).toBe(true);
  } finally {
    loaded.remove();
    style.remove();
  }
});

test("a loaded sheet that never applies holds a screen back no longer than the cap", async () => {
  const loaded = linkWith({});
  try {
    // The cap already passed: the wait settles although the sheet is still not applied.
    expect(await settledYet(sheetsApplied(performance.now() - 1))).toBe(true);
  } finally {
    loaded.remove();
  }
});

test("a stylesheet still loading holds no screen back while every loaded sheet applies", async () => {
  const loading = linkWith(null);
  try {
    expect(await settledYet(table[0].load())).toBe(true);
  } finally {
    loading.remove();
  }
});

test("the wait still ends once every loaded sheet applies when the page draws no frames", async () => {
  // WebKit renders no frame for a page another page has covered, so an animation-frame check alone never runs again.
  const frames = vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 0);
  const loaded = linkWith({});
  const style = document.createElement("style");
  document.head.append(style);
  try {
    const waiting = sheetsApplied();
    Object.defineProperty(loaded, "sheet", { configurable: true, value: style.sheet });
    let settled = false;
    void waiting.then(() => {
      settled = true;
      return settled;
    });
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(settled).toBe(true);
  } finally {
    frames.mockRestore();
    loaded.remove();
    style.remove();
  }
});

test("Line is a tab and takes no query", () => {
  const line = routes.find(({ path }) => path === "/line");
  expect(line?.nav?.label).toBe("Line");
  expect(line?.accepts("")).toBe(true);
  expect(line?.accepts("?station=farmgate")).toBe(false);
});
