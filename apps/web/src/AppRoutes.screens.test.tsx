import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { go, mapDesc, popTo, setupAppRoutes, url } from "../test-support/app-routes";
import { stubMatchMedia } from "../test-support/match-media";
import { AppRoutes, loadRouteTable } from "./AppRoutes";
import { locate } from "./icons/shapes/locate";
import { defineRoute, routes } from "./routes";
import type { RouteTable } from "./routes";

/**
 * The app's own screens in its own route table, wired by `AppRoutes` (planning#341 folded seven files into this
 * one): Nearby and the shell's one map, Route and fare (planning#190), Station detail (planning#194) and Settings
 * (planning#193). Each screen's query (ADR-0028), title and focus on arrival, and its marks on the shell's one map,
 * drawn on its route only (ADR-0030).
 */

// Stands in for the Maps script: each call is one script request, because this fake keeps no cache of its own.
// The answer never comes, so a test sees only how often the app asks. Only the Maps script test sets a key; with no
// key the app never asks.
const libraries = vi.hoisted(() => ({
  loadLibraries: vi.fn<(apiKey: string) => Promise<never>>(() => new Promise<never>(() => {})),
  resetLibraries: vi.fn<() => void>(),
}));
vi.mock("./adapters/maps/libraries", () => libraries);

// The first screen's chunk is in before any test renders, as the built HTML's preload makes it (planning#244).
setupAppRoutes(
  async () => loadRouteTable(),
  () => import("./features/nearby/Nearby"),
  () => import("./features/fare/FareScreen"),
  () => import("./features/station/StationScreen"),
  () => import("./features/settings/SettingsScreen"),
  () => import("./shell/map/MapLayer"),
  () => import("./adapters/maps"),
  () => import("./shell/SectionNav"),
);
beforeEach(() => {
  window.history.replaceState(null, "", "/");
});

const nearbyHeading = () =>
  screen.findByRole("heading", { level: 1, name: "Nearest Metro station" });
const fareHeading = () => screen.findByRole("heading", { level: 1, name: "Route and fare" });
const stationHeading = (name: string) => screen.findByRole("heading", { level: 1, name });

/** The real Nearby screen beside a second route. */
const [nearby] = routes;
const nearbyAndOther: RouteTable = [
  nearby,
  {
    path: "/other",
    title: "Other",
    accepts: (search) => search === "",
    load: () => Promise.resolve({ default: () => <h1>Other screen</h1> }),
  },
];

describe("Nearby and the shell's map", () => {
  test("planning#244 a first screen whose chunk is in is drawn without its lazy boundary's pending status", async () => {
    // Every pending status that reaches the page. A lazy boundary always suspends on its first render, so the
    // screen's own boundary would put one here, and React would then hold the screen back up to 300 ms after it.
    const statuses: string[] = [];
    const observer = new MutationObserver(() => {
      for (const status of document.querySelectorAll("output.lazy"))
        statuses.push(status.textContent ?? "");
    });
    observer.observe(document.body, { childList: true, subtree: true });
    try {
      render(<AppRoutes />);
      expect(await nearbyHeading()).toBeTruthy();
    } finally {
      observer.disconnect();
    }
    expect(statuses).toEqual([]);
    expect(document.querySelectorAll(".lazy")).toHaveLength(0);
  });

  test("METRO-111 the shell's map slot shows the line map", async () => {
    render(<AppRoutes />);
    const list = await screen.findByRole("list", {
      name: "Stations on MRT Line 6, north to south",
    });
    expect(list.querySelectorAll("li")).toHaveLength(16);
    // The control for the failure tests: once the screen has loaded, the map frame and its region exist.
    expect(document.querySelector(".app__map-frame")).not.toBeNull();
    expect(screen.getByRole("region", { name: "Line map" })).toBeTruthy();
  });

  test("METRO-169 AC3 text typed in Nearby is kept when the user switches route and returns", async () => {
    render(<AppRoutes routes={nearbyAndOther} />);
    await nearbyHeading();
    const field = screen.getByRole("combobox");
    fireEvent.change(field, { target: { value: "Fictional Lane" } });
    expect(screen.getByRole<HTMLInputElement>("combobox").value).toBe("Fictional Lane");

    await popTo("/other");
    await screen.findByRole("heading", { level: 1, name: "Other screen" });
    expect(screen.queryByRole("heading", { level: 1, name: "Nearest Metro station" })).toBeNull();

    await popTo("/");
    await nearbyHeading();
    expect(screen.getByRole<HTMLInputElement>("combobox").value).toBe("Fictional Lane");
    // The same input element: the screen was kept, not mounted again.
    expect(screen.getByRole("combobox")).toBe(field);
  });

  test("METRO-177 AC1 the map is mounted once: the same map stays through two route switches", async () => {
    render(<AppRoutes routes={nearbyAndOther} />);
    await nearbyHeading();
    const map = await screen.findByRole("region", { name: "Line map" });

    await popTo("/other");
    await screen.findByRole("heading", { level: 1, name: "Other screen" });
    // The map persists across routes: the same element, not a new mount, and none of Nearby's marks.
    expect(screen.getByRole("region", { name: "Line map" })).toBe(map);

    await popTo("/");
    await nearbyHeading();
    expect(screen.getByRole("region", { name: "Line map" })).toBe(map);
  });

  describe("with a Maps key", () => {
    beforeEach(() => {
      vi.stubEnv("VITE_GOOGLE_MAPS_API_KEY", "fake-key-for-tests");
      libraries.loadLibraries.mockClear();
    });
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    test("METRO-177 AC2 Nearby, another route and back again request the Maps script once", async () => {
      render(<AppRoutes routes={nearbyAndOther} />);
      await nearbyHeading();
      // A place query (no station matches it) is the first request for the Maps libraries.
      fireEvent.change(screen.getByRole("combobox"), { target: { value: "Fictional Lane" } });
      await waitFor(() => expect(libraries.loadLibraries).toHaveBeenCalledTimes(1));

      await popTo("/other");
      await screen.findByRole("heading", { level: 1, name: "Other screen" });
      await popTo("/");
      await nearbyHeading();
      // Every dynamic import the return could start (the adapter chunk, a second loader) has settled, with the next
      // timer tick after it (Context7-verified, Vitest `vi.dynamicImportSettled`), so a late second request is
      // counted.
      await act(async () => {
        await vi.dynamicImportSettled();
      });
      expect(libraries.loadLibraries).toHaveBeenCalledExactlyOnceWith("fake-key-for-tests");
    });
  });
});

describe("Route and fare", () => {
  test("planning#190 AC1 an arrival at /fare titles the page Route and fare and focuses its h1", async () => {
    render(<AppRoutes />);
    await nearbyHeading();
    await popTo("/fare?from=mirpur-11&to=shahbagh");
    const heading = await fareHeading();
    expect(document.title).toBe("Route and fare");
    expect(document.activeElement).toBe(heading);
    expect(screen.getByRole("button", { name: "From: Mirpur 11" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "To: Shahbag" })).toBeTruthy();
  });

  test.each([
    ["an unknown station", "/fare?from=not-a-station"],
    ["a repeated parameter", "/fare?from=pallabi&from=farmgate"],
    ["a position-like value", "/fare?from=23.8,90.4"],
    ["a parameter the route does not take", "/fare?place=farmgate"],
  ])("planning#190 AC2 %s is dropped from the URL and the screen is empty", async (_name, path) => {
    window.history.replaceState(null, "", path);
    render(<AppRoutes />);
    await fareHeading();
    expect(url()).toBe("/fare");
    expect(screen.getByRole("button", { name: "From: Choose station" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "To: Choose station" })).toBeTruthy();
    expect(document.querySelector(".ticket")).toBeNull();
  });

  test("planning#190 AC9 both ends set draw the trip on the shell map, and another route does not", async () => {
    window.history.replaceState(null, "", "/fare?from=mirpur-11&to=shahbagh");
    render(<AppRoutes />);
    await fareHeading();
    await screen.findByRole("region", { name: "Line map" });
    expect(mapDesc()).toContain("Highlighted: Mirpur 11, Shahbag.");
    expect(mapDesc()).toContain("Trip from Mirpur 11 to Shahbag.");
    await popTo("/");
    await nearbyHeading();
    expect(mapDesc()).not.toContain("Trip from");
    expect(mapDesc()).not.toContain("Highlighted");
    // Back on the kept screen, its trip is drawn again and its ids are back in the URL.
    await popTo("/fare");
    await fareHeading();
    expect(mapDesc()).toContain("Trip from Mirpur 11 to Shahbag.");
    expect(url()).toBe("/fare/mirpur-11/shahbagh");
  });

  test("planning#190 a station id in the URL sets that end and leaves the other as it is", async () => {
    window.history.replaceState(null, "", "/fare?from=pallabi&to=farmgate");
    render(<AppRoutes />);
    await fareHeading();
    await popTo("/");
    await nearbyHeading();
    // Station detail sends `?from=` alone (planning#194).
    await popTo("/fare?from=motijheel");
    await fareHeading();
    expect(screen.getByRole("button", { name: "From: Motijheel" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "To: Farmgate" })).toBeTruthy();
    expect(url()).toBe("/fare/motijheel/farmgate");
  });

  test("planning#311 a Back or Forward to an old query link of the pair already shown also becomes its page", async () => {
    window.history.replaceState(null, "", "/fare/mirpur-11/shahbagh");
    render(<AppRoutes />);
    await fareHeading();
    // The same pair by its old query link, as a Back or Forward to an entry made before planning#306 brings it.
    await popTo("/fare?from=mirpur-11&to=shahbagh");
    await vi.waitFor(() => {
      expect(url()).toBe("/fare/mirpur-11/shahbagh");
    });
    // A link naming one end of the pair shown keeps the other end, so it too becomes the pair's page, replaced once.
    const replace = vi.spyOn(window.history, "replaceState");
    await popTo("/fare?from=mirpur-11");
    await vi.waitFor(() => {
      expect(url()).toBe("/fare/mirpur-11/shahbagh");
    });
    expect(screen.getByRole("button", { name: "To: Shahbag" })).toBeTruthy();
    expect(replace).toHaveBeenCalledTimes(1);
    replace.mockRestore();
  });

  test("planning#303 R6 an unknown station id keeps the valid end, says which end it named, and leaves the URL", async () => {
    window.history.replaceState(null, "", "/fare?from=bogus&to=farmgate");
    render(<AppRoutes />);
    await fareHeading();
    expect(screen.getByRole("button", { name: "From: Choose station" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "To: Farmgate" })).toBeTruthy();
    expect(
      screen.getByText("The link’s From station isn’t on Line 6. Choose one instead."),
    ).toBeTruthy();
    expect(screen.queryByText(/To station isn’t on Line 6/u)).toBeNull();
    expect(window.location.search).toBe("?to=farmgate");
  });

  test("planning#306 a fare pair's own page, /fare/<from>/<to>, draws the pair and keeps its URL", async () => {
    window.history.replaceState(null, "", "/fare/mirpur-11/shahbagh");
    render(<AppRoutes />);
    await fareHeading();
    expect(screen.getByRole("button", { name: "From: Mirpur 11" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "To: Shahbag" })).toBeTruthy();
    expect(document.querySelector(".ticket")).not.toBeNull();
    expect(url()).toBe("/fare/mirpur-11/shahbagh");
  });

  test.each([
    ["a position-like From", "/fare/23.8,90.4/motijheel"],
    ["a position-like To", "/fare/motijheel/23.8,90.4"],
    ["an encoded position-like From", "/fare/23%2E8%2C90%2E4/motijheel"],
    ["a pair's page with an end in the query too", "/fare/mirpur-11/shahbagh?from=pallabi"],
    ["a pair's page with a query the route does not take", "/fare/mirpur-11/shahbagh?place=x"],
  ])(
    "planning#306 %s is refused: the URL becomes /fare and the screen is empty",
    async (_name, path) => {
      window.history.replaceState(null, "", path);
      render(<AppRoutes />);
      await fareHeading();
      expect(url()).toBe("/fare");
      expect(screen.getByRole("button", { name: "From: Choose station" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "To: Choose station" })).toBeTruthy();
      expect(document.querySelector(".ticket")).toBeNull();
    },
  );

  test("planning#306 an unknown station in a pair's page keeps the valid end and writes back only its id", async () => {
    window.history.replaceState(null, "", "/fare/bogus/farmgate");
    render(<AppRoutes />);
    await fareHeading();
    expect(screen.getByRole("button", { name: "To: Farmgate" })).toBeTruthy();
    expect(
      screen.getByText("The link’s From station isn’t on Line 6. Choose one instead."),
    ).toBeTruthy();
    expect(url()).toBe("/fare?to=farmgate");
  });
});

describe("Station detail", () => {
  test("planning#194 AC1 planning#300 an arrival at /station titles the page with the station's name, focuses the station's h1 and highlights it", async () => {
    render(<AppRoutes />);
    await nearbyHeading();
    await popTo("/station/farmgate");
    const heading = await stationHeading("Farmgate");
    expect(document.title).toBe("Farmgate station");
    expect(document.activeElement).toBe(heading);
    await screen.findByRole("region", { name: "Line map" });
    expect(mapDesc()).toContain("Highlighted: Farmgate.");
  });

  test.each([
    ["no station", "/station"],
    ["an unknown station", "/station?station=not-a-station"],
    ["a repeated parameter", "/station?station=pallabi&station=farmgate"],
    ["a position-like value", "/station?station=23.8,90.4"],
    ["a parameter the route does not take", "/station?from=farmgate"],
    ["planning#305 an unknown station's page", "/station/not-a-station"],
    ["planning#305 a position-like page", "/station/23.8,90.4"],
    ["planning#305 an encoded position-like page", "/station/23%2E8%2C90%2E4"],
    [
      "planning#305 a station's page with its id in the query too",
      "/station/farmgate?station=pallabi",
    ],
    [
      "planning#305 a station's page with a query the route does not take",
      "/station/farmgate?from=pallabi",
    ],
  ])(
    "planning#194 AC6 %s shows the empty state, nothing throws and the URL is /station",
    async (_name, path) => {
      window.history.replaceState(null, "", path);
      render(<AppRoutes />);
      await stationHeading("Station");
      expect(url()).toBe("/station");
      expect(screen.getByText("Choose a station on the line")).toBeTruthy();
      expect(screen.getByRole("link", { name: "Go to Nearby" }).getAttribute("href")).toBe("/");
    },
  );

  test("planning#305 an old link, /station?station=<id>, becomes the station's own page in place, with no new history entry", async () => {
    window.history.replaceState(null, "", "/station?station=farmgate");
    const entries = window.history.length;
    render(<AppRoutes />);
    await stationHeading("Farmgate");
    await vi.waitFor(() => {
      expect(url()).toBe("/station/farmgate");
    });
    expect(window.history.length).toBe(entries);
    expect(document.title).toBe("Farmgate station");
  });

  test("planning#304 a Back or Forward to an old query link of the station already shown also becomes its page", async () => {
    window.history.replaceState(null, "", "/station/farmgate");
    render(<AppRoutes />);
    await stationHeading("Farmgate");
    // The same station by its old query link, as a Back or Forward to an entry made before planning#305 brings it.
    await popTo("/station?station=farmgate");
    await vi.waitFor(() => {
      expect(url()).toBe("/station/farmgate");
    });
  });

  test("planning#194 AC7 Station detail is no tab: the section nav has no link to it and marks no tab current", async () => {
    window.history.replaceState(null, "", "/station/farmgate");
    render(<AppRoutes />);
    await stationHeading("Farmgate");
    const nav = await screen.findByRole("navigation", { name: "Sections" });
    const tabs = within(nav).getAllByRole("link");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Nearby", "Fare", "Line", "Settings"]);
    expect(tabs.some((tab) => tab.getAttribute("href")?.startsWith("/station") === true)).toBe(
      false,
    );
    expect(tabs.filter((tab) => tab.hasAttribute("aria-current"))).toEqual([]);
  });

  test("planning#194 AC3 AC8 a trip name opens its Station detail; Set as origin hands it back with the other end kept", async () => {
    window.history.replaceState(null, "", "/fare?from=pallabi&to=farmgate");
    render(<AppRoutes />);
    await fareHeading();
    const trip = screen.getByRole("region", { name: "Stations on this trip" });
    fireEvent.click(within(trip).getByRole("link", { name: "Farmgate" }));
    await stationHeading("Farmgate");
    expect(url()).toBe("/station/farmgate");
    // Another station, then Set as origin: From is that station and To stays Farmgate.
    await popTo("/station/motijheel");
    await stationHeading("Motijheel");
    fireEvent.click(screen.getByRole("button", { name: "Set as origin" }));
    await fareHeading();
    expect(screen.getByRole("button", { name: "From: Motijheel" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "To: Farmgate" })).toBeTruthy();
    expect(url()).toBe("/fare/motijheel/farmgate");
  });
});

const themeRadio = (name: string) =>
  within(screen.getByRole("group", { name: "Theme" })).getByRole<HTMLInputElement>("radio", {
    name,
  });

describe("Settings", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
    stubMatchMedia(() => false);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
  });

  const settingsRoute = routes.find(({ path }) => path === "/settings");
  if (settingsRoute === undefined) throw new Error("the app has no Settings route");
  /** The real Settings route beside a light home screen. */
  const table: RouteTable = [
    defineRoute({
      path: "/",
      title: "Home",
      nav: { label: "Nearby", icon: locate },
      params: {},
      load: () => Promise.resolve({ default: () => <h1>Home screen</h1> }),
    }),
    settingsRoute,
  ];
  test("planning#193 Settings is a routed screen at /settings with its title and a Settings tab", async () => {
    window.history.replaceState(null, "", "/settings");
    render(<AppRoutes routes={table} />);
    await screen.findByRole("heading", { level: 1, name: "Settings" });
    expect(document.title).toContain("Settings");
    const nav = await screen.findByRole("navigation");
    expect(within(nav).getByRole("link", { name: "Settings" }).getAttribute("aria-current")).toBe(
      "page",
    );
  });

  test("planning#193 AC2 a header press while Settings is kept hidden shows on the radio group when it returns", async () => {
    window.history.replaceState(null, "", "/settings");
    render(<AppRoutes routes={table} />);
    await screen.findByRole("heading", { level: 1, name: "Settings" });
    const system = themeRadio("System");
    expect(system.checked).toBe(true);

    await go("/");
    await screen.findByRole("heading", { level: 1, name: "Home screen" });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Theme: System. Switch to Light" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Theme: Light. Switch to Dark" }));
    });

    await go("/settings");
    await screen.findByRole("heading", { level: 1, name: "Settings" });
    // The same screen, kept: its System radio is the element seen before, and Dark is now the checked one.
    expect(themeRadio("System")).toBe(system);
    expect(themeRadio("Dark").checked).toBe(true);
    expect(system.checked).toBe(false);
  });
});
