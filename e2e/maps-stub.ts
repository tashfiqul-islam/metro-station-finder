import type { Page } from "@playwright/test";

import { isRecord } from "../scripts/lib/guards";
import { GOOGLE_HOSTS, expect } from "./fixtures";

/**
 * A fake of the Maps JavaScript API for the browser journeys (METRO-88). It is served by `page.route` at the
 * real `https://maps.googleapis.com/maps/api/js` URL, so the browser still checks that URL against the
 * enforced `script-src`. Every other Google host is aborted and recorded: a test run never reaches Google.
 * Since METRO-163 the app draws its own search field, so the stub serves `AutocompleteSuggestion` and
 * `AutocompleteSessionToken` and records every request (input, region, restriction box, token) and every
 * `fetchFields`; what Google itself answers is verified only by hand against real Google. Synthetic
 * coordinates only; the key the app sends is the fake `fake-key-for-tests`.
 */

/**
 * The Maps script's URL, as the stub routes it. A test that must know the script was asked for waits on the request
 * with `page.waitForRequest(MAPS_SCRIPT)`, started before the action that asks (planning#281).
 */
export const MAPS_SCRIPT = "https://maps.googleapis.com/maps/api/js*";

export interface StubOptions {
  /** Abort the Maps script itself (a blocked or failed load). */
  readonly scriptFails?: boolean;
  /**
   * Hold the Maps script until the test calls `releaseScript` (METRO-114, METRO-129). The test, not a timer,
   * decides when the load completes, so a slow runner cannot make it miss a state it asserts. A held script
   * is also let go when the page closes, so no route outlives its test.
   */
  readonly holdScript?: boolean;
  /**
   * `computeRoutes` stays in flight until the test calls `releaseRoute` (METRO-131; a route in flight while the
   * result is replaced). The test, not a timer, decides when the answer arrives. The gate lives in the page, so
   * it ends with the page.
   */
  readonly holdRoute?: boolean;
  /** `fetchFields` rejects with an error whose message carries a coordinate. */
  readonly fetchFails?: boolean;
  /** `fetchAutocompleteSuggestions` rejects with an error whose message carries a key. */
  readonly suggestFails?: boolean;
  /** `fetchAutocompleteSuggestions` answers with no suggestion at all. */
  readonly emptySuggestions?: boolean;
  /** `computeRoutes` rejects with an error whose message carries a key. */
  readonly routeFails?: boolean;
  /** The `Map` constructor throws an error whose message carries a key (planning#197). */
  readonly mapThrows?: boolean;
  /** The map's first `idle` waits until the test calls `releaseIdle` (planning#197). */
  readonly holdIdle?: boolean;
  /**
   * The map reports `idle` but never `tilesloaded`, as when every tile is blocked or fails (planning#241: an ad
   * blocker answered the tile requests with `ERR_BLOCKED_BY_CLIENT`).
   */
  readonly blockTiles?: boolean;
  /**
   * The overlay's `onAdd` and first `draw` wait until the test calls `releaseOverlay` (planning#238). Google calls
   * `onAdd` after `setMap`, not inside it, so a map can report idle before the marks have a pane.
   */
  readonly holdOverlay?: boolean;
  /** The map's frame holds a tab stop, as Google's map div and attribution links do on the live map (planning#238). */
  readonly focusableMap?: boolean;
  /**
   * `fitBounds` scales and centres what it frames to fill the room its padding leaves, as close as Google's fit can come
   * (planning#372), and `setZoom` and `panBy` then scale and move that camera. Off, the camera stays and the call is only recorded.
   */
  readonly movingCamera?: boolean;
}

/** One `google.maps.Map` the page made, as the stub saw it (planning#197). */
export interface MapRecord {
  /** The constructor options, as JSON: `styles`, `colorScheme`, `backgroundColor` and the rest. */
  readonly options: Readonly<Record<string, unknown>>;
  /** Every `setOptions` argument, in order. */
  readonly setOptions: readonly Readonly<Record<string, unknown>>[];
}

/** One `fetchAutocompleteSuggestions` request as the stub saw it. */
export interface AutocompleteCall {
  readonly input: string;
  readonly includedRegionCodes: readonly string[];
  readonly locationRestriction: Readonly<Record<string, number>>;
  /** The session token's serial number: tokens are numbered in the order the page made them. */
  readonly token: number;
}

export interface StubCalls {
  readonly autocomplete: AutocompleteCall[];
  readonly fetchFields: unknown[];
  readonly routes: unknown[];
  readonly scriptUrls: string[];
  /** Names of the libraries whose `importLibrary` promise has resolved in the page, in order. */
  readonly librariesImported: string[];
  /** How many `computeRoutes` calls have reached their answer (or their failure). */
  readonly routesAnswered: number;
  /** Every base map made, in order (planning#197). */
  readonly maps: readonly MapRecord[];
  /**
   * Each camera move the app made, in order: `panBy` and `fitBounds` (which Google may animate) or `moveCamera` (at
   * once). A new map's first fit is a `fitBounds`.
   */
  readonly camera: readonly string[];
  /** Each `fitBounds` call, in order: what it framed and the room it had (planning#347). */
  readonly fits: readonly FitRecord[];
}

/** One `fitBounds` call as the stub saw it. */
export interface FitRecord {
  readonly north: number;
  readonly south: number;
  readonly east: number;
  readonly west: number;
  /**
   * The room the fit left in CSS pixels: the smaller of the map's width and height less the padding (planning#347: a
   * fit with no room is what the QA run saw before the live map centred far north of the line).
   */
  readonly room: number;
}

/**
 * Where the synthetic places are: near Motijheel and near Uttara North (the end stations of the line), and one in the
 * open Atlantic, far outside the Dhaka area (planning#336: Google's restriction would never list it, so it stands
 * for a place that reaches the app some other way).
 */
const SPOTS = {
  motijheel: { lat: 23.728, lng: 90.419 },
  uttara: { lat: 23.87, lng: 90.367 },
  offshore: { lat: 0, lng: -30 },
} as const;
export type Spot = keyof typeof SPOTS;

/** The text that makes the stub list a place at that spot. None is a station name, so Places is asked. */
export const placeQuery = (spot: Spot): string =>
  `${spot.charAt(0).toUpperCase()}${spot.slice(1)} Area`;

/**
 * The stub's `places` library (METRO-163). A query that contains a spot's name lists one place there, named
 * "<Spot> Area", then "Second suggestion" (near Uttara) and "Third suggestion" (near Motijheel); any other query
 * lists the last two only. Token serial numbers let a test see which requests shared a session.
 */
const STUB_SCRIPT = `
(() => {
  const state = window.__metroStub;
  const spots = ${JSON.stringify(SPOTS)};
  let tokens = 0;
  class FakeToken {
    constructor() {
      tokens += 1;
      this.serial = tokens;
    }
  }
  const text = (value) => ({ text: value, matches: [] });
  const prediction = (id, name, detail, location) => ({
    placePrediction: {
      placeId: id,
      text: text(name + ", " + detail),
      mainText: text(name),
      secondaryText: text(detail),
      // Like Google's Place: no location until fetchFields has resolved, so reading it early throws.
      toPlace: () => {
        let fetched = false;
        return {
          get location() {
            if (!fetched) throw new Error("location read before fetchFields resolved");
            return { lat: () => location.lat, lng: () => location.lng };
          },
          fetchFields: async (request) => {
            state.fetchFields.push(request.fields);
            if (state.options.fetchFails) throw new Error("secret lat=" + location.lat);
            fetched = true;
          },
        };
      },
    },
  });
  // planning#197: the raster Map class and OverlayView. The map records its options and setOptions calls, reports
  // idle once (at once, or when the test lets it go) and then tilesloaded (unless tiles are blocked), and draws, as Google does, an overlay pane that panBy translates
  // without a redraw (a drag) and Google's attribution (logo bottom left, terms bottom right) at its bottom corners.
  // A linear projection gives div pixels in the pane.
  class FakeMap {
    constructor(element, options) {
      if (state.options.mapThrows) throw new Error("secret key=abc");
      this.element = element;
      this.zoom = 12;
      this.handlers = [];
      this.overlays = [];
      this.offset = { x: 0, y: 0 };
      this.scale = 5000;
      // A synthetic point from the coordinate gate's list, never a real place.
      this.center = { lat: 23.8, lng: 90.4 };
      this.record = { options: JSON.parse(JSON.stringify(options)), setOptions: [] };
      state.maps.push(this.record);
      const frame = document.createElement("div");
      frame.className = "stub-gm-style";
      // CSSOM writes, as Google's own script makes them (the CSP allows no inline style attribute or element).
      const place = (node, rules) => {
        for (const [name, value] of Object.entries(rules)) node.style.setProperty(name, value);
      };
      // Google writes an inline position and overflow on the map's element, which overrode the stylesheet's fixed
      // position (planning#241: the owner's DOM probe on the live map measured .gmap at 1422 by 0 after a search).
      place(element, { position: "relative", overflow: "hidden" });
      // Google writes backgroundColor inline on its frame, the map element's first child, once, at creation
      // (planning#365: probed on the live map); it shows through the seams between raster tiles.
      place(frame, {
        position: "absolute",
        inset: "0",
        overflow: "hidden",
        "background-color": options.backgroundColor,
      });
      this.pane = document.createElement("div");
      this.pane.className = "stub-pane";
      place(this.pane, { position: "absolute", left: "0", top: "0" });
      frame.append(this.pane);
      for (const [name, text, side] of [
        ["stub-attribution stub-logo", "Google", "left"],
        ["stub-attribution stub-terms", "Terms", "right"],
      ]) {
        // The terms are a row 14 px high, as measured on the live map (planning#373); the logo is taller.
        // Text, not links: Google's own logo and terms links add tab stops on the live map, which only a check by
        // hand against real Google can count.
        const mark = document.createElement("span");
        mark.className = name;
        mark.textContent = text;
        place(mark, { position: "absolute", bottom: "0", [side]: "0", padding: "4px", background: "#fff", color: "#000" });
        if (side === "right") place(mark, { padding: "0 6px", font: "10px/14px sans-serif" });
        frame.append(mark);
      }
      if (state.options.focusableMap) {
        const stop = document.createElement("div");
        stop.className = "stub-focusable";
        stop.tabIndex = 0;
        stop.textContent = "Map";
        frame.append(stop);
      }
      element.append(frame);
      const emit = (name) => {
        for (const [event, handler] of [...this.handlers]) if (event === name) handler();
      };
      // Google reports idle, then, once the visible tiles are in, tilesloaded; with every tile blocked, idle alone.
      const idle = () => {
        state.idled = true;
        emit("idle");
        if (!state.options.blockTiles) setTimeout(() => emit("tilesloaded"), 0);
      };
      if (state.options.holdIdle) state.idleGate.then(idle);
      else setTimeout(idle, 0);
    }
    setOptions(options) {
      this.record.setOptions.push(JSON.parse(JSON.stringify(options)));
    }
    redraw() {
      for (const overlay of this.overlays) overlay.draw();
    }
    fitBounds(bounds, padding) {
      state.camera.push("fitBounds");
      const box = this.element.getBoundingClientRect();
      state.fits.push({
        ...bounds,
        room: Math.min(box.width - padding.left - padding.right, box.height - padding.top - padding.bottom),
      });
      if (state.options.movingCamera) {
        this.scale = Math.min(
          (box.width - padding.left - padding.right) / (bounds.east - bounds.west),
          (box.height - padding.top - padding.bottom) / (bounds.north - bounds.south),
        );
        const x = ((bounds.west + bounds.east) / 2 - 90.33) * this.scale + box.width / 4;
        const y = (23.89 - (bounds.north + bounds.south) / 2) * this.scale + box.height / 8;
        this.slide(
          (padding.left + box.width - padding.right) / 2 - x,
          (padding.top + box.height - padding.bottom) / 2 - y,
        );
      }
      this.redraw();
    }
    // With movingCamera: where the pane is, in pixels.
    slide(x, y) {
      this.at = { x, y };
      this.pane.style.setProperty("transform", "translate(" + x + "px, " + y + "px)");
    }
    // Both move the pane by the same pixels: panBy as Google's animated pan, moveCamera at once (one projection
    // scale, 5000 px per degree). Each call is recorded, so a test can tell which one the app used.
    // planning#358: Google keeps the camera inside restriction.latLngBounds; the stub clamps the centre to the box (a
    // looser rule than Google's, which keeps the view inside it), so a move past the edge stops there.
    shift(dx, dy) {
      const box = this.record.options.restriction?.latLngBounds;
      const clamp = (value, low, high) => (box ? Math.min(high, Math.max(low, value)) : value);
      const lat = clamp(this.center.lat - dy / 5000, box?.south, box?.north);
      const lng = clamp(this.center.lng + dx / 5000, box?.west, box?.east);
      const x = (lng - this.center.lng) * 5000;
      const y = (this.center.lat - lat) * 5000;
      this.offset = { x: this.offset.x + x, y: this.offset.y + y };
      this.center = { lat, lng };
      this.pane.style.setProperty(
        "transform",
        "translate(" + -this.offset.x + "px, " + -this.offset.y + "px)",
      );
    }
    panBy(x, y) {
      state.camera.push("panBy");
      if (this.at) this.slide(this.at.x - x, this.at.y - y);
      else this.shift(x, y);
    }
    getCenter() {
      const { lat, lng } = this.center;
      return { lat: () => lat, lng: () => lng };
    }
    // The app hands over the projection's LatLng, as Google's own fromDivPixelToLatLng gives it.
    moveCamera({ center, zoom }) {
      state.camera.push("moveCamera");
      if (center) this.shift((center.lng() - this.center.lng) * 5000, (this.center.lat - center.lat()) * 5000);
      if (zoom !== undefined) {
        this.zoom = zoom;
        this.redraw();
      }
    }
    getZoom() {
      return this.zoom;
    }
    setZoom(zoom) {
      // With movingCamera: a level doubles the scale around the middle of the map, as Google's zoom does.
      if (this.at) {
        const box = this.element.getBoundingClientRect();
        const by = 2 ** (zoom - this.zoom);
        const move = (size, from, at) => size / 2 - ((size / 2 - at - from) * by + from);
        this.scale *= by;
        this.slide(move(box.width, box.width / 4, this.at.x), move(box.height, box.height / 8, this.at.y));
      }
      this.zoom = zoom;
      this.redraw();
    }
    addListener(event, handler) {
      const entry = [event, handler];
      this.handlers.push(entry);
      return { remove: () => { this.handlers = this.handlers.filter((item) => item !== entry); } };
    }
  }
  class FakeOverlayView {
    setMap(map) {
      this.map = map;
      if (map === null) {
        this.onRemove();
        return;
      }
      const add = () => {
        this.onAdd();
        map.overlays.push(this);
        setTimeout(() => this.draw(), 0);
      };
      if (state.options.holdOverlay) state.overlayGate.then(add);
      else add();
    }
    getPanes() {
      return this.map ? { overlayLayer: this.map.pane } : null;
    }
    getProjection() {
      const box = this.map.element.getBoundingClientRect();
      return {
        fromLatLngToDivPixel: ({ lat, lng }) => ({
          x: (lng - 90.33) * this.map.scale + box.width / 4,
          y: (23.89 - lat) * this.map.scale + box.height / 8,
        }),
        fromDivPixelToLatLng: ({ x, y }) => ({
          lat: () => 23.89 - (y - box.height / 8) / this.map.scale,
          lng: () => 90.33 + (x - box.width / 4) / this.map.scale,
        }),
      };
    }
  }
  const libraries = {
    core: {},
    maps: { Map: FakeMap, OverlayView: FakeOverlayView },
    places: {
      AutocompleteSessionToken: FakeToken,
      AutocompleteSuggestion: {
        fetchAutocompleteSuggestions: async (request) => {
          state.autocomplete.push({
            input: request.input,
            includedRegionCodes: request.includedRegionCodes,
            locationRestriction: request.locationRestriction,
            token: request.sessionToken.serial,
          });
          if (state.options.suggestFails) throw new Error("secret key=abc");
          if (state.options.emptySuggestions) return { suggestions: [] };
          const lower = request.input.toLowerCase();
          const spot = Object.keys(spots).find((name) => lower.includes(name));
          const list = [];
          if (spot) {
            const title = spot.charAt(0).toUpperCase() + spot.slice(1);
            list.push(prediction("stub-" + spot, title + " Area", "Dhaka", spots[spot]));
          }
          list.push(prediction("stub-second", "Second suggestion", "Dhaka", spots.uttara));
          list.push(prediction("stub-third", "Third suggestion", "Dhaka", spots.motijheel));
          return { suggestions: list };
        },
      },
    },
    routes: {
      Route: {
        computeRoutes: async (request) => {
          state.routes.push(request);
          if (state.options.holdRoute) await state.routeGate;
          state.routesAnswered += 1;
          if (state.options.routeFails) throw new Error("secret key=abc");
          // planning#345: the path as Google gives it (LatLngAltitude getters), with one bend between the ends so a
          // drawn route is not merely the straight line. Derived from the request, never a real street.
          const { origin, destination } = request;
          const point = (lat, lng) => ({ get lat() { return lat; }, get lng() { return lng; }, altitude: 0 });
          const path = [
            point(origin.lat, origin.lng),
            point(origin.lat, destination.lng),
            point(destination.lat, destination.lng),
          ];
          // planning#355: a car route answers its own numbers, so a test can tell the modes apart.
          if (request.travelMode === "DRIVING") {
            return { routes: [{ distanceMeters: 2600, durationMillis: 360000, path }] };
          }
          return { routes: [{ distanceMeters: 1234, durationMillis: 900000, path }] };
        },
      },
    },
  };
  google.maps.version = "3.66.stub";
  // The name is recorded when the promise resolves, before the caller's continuation runs: a test that sees it
  // knows the libraries are in the app's hands, not merely that the script ran.
  google.maps.importLibrary = (name) =>
    Promise.resolve(libraries[name]).then((library) => {
      state.librariesImported.push(name);
      return library;
    });
  google.maps.__ib__();
})();
`;

const keep = (item: unknown): unknown => item;

function toFit(item: unknown): FitRecord {
  if (!isRecord(item)) throw new Error("the Maps stub recorded a malformed fit");
  const { north, south, east, west, room } = item;
  if (
    typeof north !== "number" ||
    typeof south !== "number" ||
    typeof east !== "number" ||
    typeof west !== "number" ||
    typeof room !== "number"
  )
    throw new Error("the Maps stub recorded a malformed fit");
  return { north, south, east, west, room };
}

function toMapRecord(item: unknown): MapRecord {
  if (!isRecord(item) || !isRecord(item["options"]) || !Array.isArray(item["setOptions"]))
    throw new Error("the Maps stub recorded a malformed map");
  return { options: item["options"], setOptions: item["setOptions"].filter(isRecord) };
}

function toCall(item: unknown): AutocompleteCall {
  if (!isRecord(item)) throw new Error("the Maps stub recorded a malformed request");
  const { input, includedRegionCodes, locationRestriction, token } = item;
  if (
    typeof input !== "string" ||
    !Array.isArray(includedRegionCodes) ||
    !isRecord(locationRestriction) ||
    typeof token !== "number"
  ) {
    throw new Error("the Maps stub recorded a malformed request");
  }
  return {
    input,
    includedRegionCodes: includedRegionCodes.map(String),
    locationRestriction: Object.fromEntries(
      Object.entries(locationRestriction).map(([name, value]) => [name, Number(value)]),
    ),
    token,
  };
}

/**
 * Pages a service worker may control (METRO-106, ADR-0024). Playwright route stubs are not applied to such a page
 * in every browser (WebKit let the real Maps script through), so the helpers that touch the place search, whose
 * first query loads Google, refuse to run on one. A structural guard, not a convention.
 */
const withWorker = new WeakSet<Page>();
export function workerMayControl(page: Page): void {
  withWorker.add(page);
}
function noGoogleHere(page: Page): void {
  if (withWorker.has(page)) {
    throw new Error("The place search must not be touched on a page a service worker may control");
  }
}

/** The one search field of Nearby: stations and places (METRO-163). Guarded like every place-search helper. */
export const placeSearch = (page: Page) => {
  noGoogleHere(page);
  return page.getByRole("combobox", { name: "Search a place or station", exact: true });
};

/**
 * planning#355: over the directions view the search is not drawn; pressing the place or position field opens it, as in
 * Google Maps. Does nothing at rest.
 */
export async function openStart(page: Page): Promise<void> {
  const start = page.getByRole("button", { name: /, change the (?:start|end)$/u });
  if ((await start.count()) > 0) await start.click();
}

/** The Places group's options of the open list: place suggestions, never stations. */
export const placeOptions = (page: Page) =>
  page.getByRole("group", { name: "Places", exact: true }).getByRole("option");

/** `MapsStub.loaded`, for helpers that hold only the page. */
async function librariesLoaded(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const imported: unknown = Reflect.get(Reflect.get(window, "__metroStub"), "librariesImported");
    return Array.isArray(imported) && imported.length === 3;
  });
}

/**
 * Types a place query the way a user does and chooses the first suggestion with the keyboard: the field is
 * typed into (the first query that Places is asked for loads the stub), the libraries and then the Places group
 * are waited for, then ArrowDown to the first place and Enter. Waits on the page, never on time.
 */
export async function searchForPlace(page: Page, spot: Spot): Promise<void> {
  await openStart(page);
  const field = placeSearch(page);
  await field.fill(placeQuery(spot));
  await librariesLoaded(page);
  const first = placeOptions(page).first();
  await expect(first).toBeVisible();
  // No station matches these texts, so the first option is a place; ArrowDown makes it active.
  await field.press("ArrowDown");
  await expect(first).toHaveAttribute("aria-selected", "true");
  await field.press("Enter");
}

export interface MapsStub {
  /** Hosts of Google requests the stub aborted (host names only, never a URL or key). */
  readonly blocked: string[];
  calls(): Promise<StubCalls>;
  /** Lets a held script answer now (it then fails or succeeds as `scriptFails` says). A no-op when not held. */
  releaseScript(): void;
  /** Lets a held `computeRoutes` answer now. A no-op when not held. */
  releaseRoute(): Promise<void>;
  /**
   * Resolves once a `computeRoutes` call has answered (planning#281). A route asked for from a device fix first loads
   * the Maps adapter chunk and then the script, and under load that can take longer than 5 s. No timeout of its own,
   * as in `screenReady`: the test timeout bounds it. It only sequences; it asserts nothing.
   */
  routed(): Promise<void>;
  /** Lets a held map report idle now (planning#197). A no-op when not held. */
  releaseIdle(): Promise<void>;
  /** Lets a held overlay be added and drawn now (planning#238). A no-op when not held. */
  releaseOverlay(): Promise<void>;
  /** Resolves once a map has reported idle (planning#241). */
  idled(): Promise<void>;
  /**
   * Resolves once the page holds the three libraries (planning#275). The first focus of the search field fetches the
   * Maps adapter chunk and then the script, with no state the page shows while they load; under load the local server
   * took over 5 s to answer that chunk. No timeout of its own, as in `screenReady`: the test timeout bounds it. It only
   * sequences; it asserts nothing.
   */
  loaded(): Promise<void>;
  /** Calls `window.gm_authFailure`, as Google does when it refuses the key (planning#197). */
  failAuth(): Promise<void>;
}

export async function installMapsStub(page: Page, options: StubOptions = {}): Promise<MapsStub> {
  const blocked: string[] = [];
  const scriptUrls: string[] = [];
  const { promise: gate, resolve: releaseScript } = Promise.withResolvers<void>();
  const release = (): void => releaseScript();
  // A script still held when the page closes is let go, so the pending route handler ends with the test.
  page.once("close", release);
  await page.addInitScript((given) => {
    const { promise: routeGate, resolve: letGo } = Promise.withResolvers<void>();
    const { promise: idleGate, resolve: letIdle } = Promise.withResolvers<void>();
    const { promise: overlayGate, resolve: letOverlay } = Promise.withResolvers<void>();
    Reflect.set(window, "__metroStub", {
      options: given,
      autocomplete: [],
      fetchFields: [],
      routes: [],
      routesAnswered: 0,
      librariesImported: [],
      maps: [],
      camera: [],
      fits: [],
      routeGate,
      idleGate,
      overlayGate,
    });
    Reflect.set(window, "__metroReleaseRoute", letGo);
    Reflect.set(window, "__metroReleaseIdle", letIdle);
    Reflect.set(window, "__metroReleaseOverlay", letOverlay);
  }, options);
  // Later routes win in Playwright, so the catch-all is registered first.
  await page.route(GOOGLE_HOSTS, async (route) => {
    blocked.push(new URL(route.request().url()).host);
    await route.abort();
  });
  await page.route(MAPS_SCRIPT, async (route) => {
    scriptUrls.push(route.request().url());
    if (options.holdScript === true) {
      await gate;
      if (page.isClosed()) return;
    }
    if (options.scriptFails === true) {
      await route.abort();
      return;
    }
    await route.fulfill({ contentType: "text/javascript", body: STUB_SCRIPT });
  });
  return {
    blocked,
    releaseScript: release,
    releaseRoute: async () => {
      await page.evaluate(() => {
        const letGo: unknown = Reflect.get(window, "__metroReleaseRoute");
        if (typeof letGo === "function") Reflect.apply(letGo, undefined, []);
      });
    },
    routed: async () => {
      await page.waitForFunction(() => {
        const answered: unknown = Reflect.get(Reflect.get(window, "__metroStub"), "routesAnswered");
        return typeof answered === "number" && answered > 0;
      });
    },
    releaseIdle: async () => {
      await page.evaluate(() => {
        const letGo: unknown = Reflect.get(window, "__metroReleaseIdle");
        if (typeof letGo === "function") Reflect.apply(letGo, undefined, []);
      });
    },
    releaseOverlay: async () => {
      await page.evaluate(() => {
        const letGo: unknown = Reflect.get(window, "__metroReleaseOverlay");
        if (typeof letGo === "function") Reflect.apply(letGo, undefined, []);
      });
    },
    idled: async () => {
      await page.waitForFunction(
        () => Reflect.get(Reflect.get(window, "__metroStub"), "idled") === true,
      );
    },
    loaded: () => librariesLoaded(page),
    failAuth: async () => {
      await page.evaluate(() => {
        const refuse: unknown = Reflect.get(window, "gm_authFailure");
        if (typeof refuse !== "function") throw new Error("the page defines no gm_authFailure");
        Reflect.apply(refuse, window, []);
      });
    },
    calls: async () => {
      const raw = await page.evaluate(() => JSON.stringify(Reflect.get(window, "__metroStub")));
      const recorded: unknown = JSON.parse(raw);
      if (!isRecord(recorded)) throw new Error("the Maps stub recorded nothing");
      const {
        autocomplete,
        fetchFields,
        routes,
        librariesImported,
        routesAnswered,
        maps,
        camera,
        fits,
      } = recorded;
      if (
        !Array.isArray(autocomplete) ||
        !Array.isArray(fetchFields) ||
        !Array.isArray(routes) ||
        !Array.isArray(librariesImported) ||
        !Array.isArray(maps) ||
        !Array.isArray(camera) ||
        !Array.isArray(fits)
      )
        throw new Error("the Maps stub recorded no call lists");
      if (typeof routesAnswered !== "number") throw new Error("the Maps stub recorded no progress");
      return {
        autocomplete: autocomplete.map(toCall),
        fetchFields: fetchFields.map(keep),
        routes: routes.map(keep),
        scriptUrls,
        librariesImported: librariesImported.map(String),
        routesAnswered,
        maps: maps.map(toMapRecord),
        camera: camera.map(String),
        fits: fits.map(toFit),
      };
    },
  };
}

/** The /api requests a page makes, to prove none of them carries a position. */
export function trackApiRequests(page: Page): { url: string; headers: string; body: string }[] {
  const requests: { url: string; headers: string; body: string }[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) {
      requests.push({
        url: request.url(),
        headers: JSON.stringify(request.headers()),
        body: request.postData() ?? "",
      });
    }
  });
  return requests;
}

/**
 * A web-vitals report holds one legitimate number, `value` (for example an LCP of 1023.8712), which could
 * contain a coordinate fragment by chance. Only that number is masked, and only in /api/vitals bodies; the
 * URL, the headers and every other byte of every request are still scanned (the vitals e2e checks the keys).
 */
const maskVitalValue = (r: { url: string; body: string }) =>
  new URL(r.url).pathname === "/api/vitals"
    ? r.body.replace(/("value":)-?[\d.eE+-]+/u, "$1MASKED")
    : r.body;

/**
 * Asserts no recorded /api request carries a position. Not vacuous: it first makes one real request to
 * /api, which the listener must record, and then checks that request and any earlier one.
 */
export async function expectNoCoordinateInApi(
  page: Page,
  requests: readonly { url: string; headers: string; body: string }[],
): Promise<void> {
  // The page also sends its own web-vitals reports to /api/vitals at any moment (METRO-44); they stay in
  // `requests`, so the coordinate check below covers them, but only the probe is counted here.
  const probes = () =>
    requests.filter((request) => new URL(request.url).pathname === "/api/probe").length;
  const before = probes();
  // /api/probe is not a real route, so answer this probe in the browser: the request event still fires.
  await page.route("**/api/probe", (route) => route.fulfill({ status: 200, body: "{}" }));
  await page.evaluate(() => fetch("/api/probe").then((response) => response.status));
  expect(probes(), "the /api listener records requests").toBe(before + 1);
  const everything = requests.map((r) => `${r.url} ${r.headers} ${maskVitalValue(r)}`).join("\n");
  for (const fragment of [
    "23.87",
    "90.367",
    "23.728",
    "90.419",
    // The offshore spot (planning#336), unkeyed; keyed forms are caught by the key fragments below. A bare "-30"
    // would also match dates and ids, so the pair is matched with its separator.
    "0,-30",
    "0%2C-30",
    "0, -30",
    "lat=",
    "lng=",
    "latitude",
    '"lat"',
    '"lng"',
  ]) {
    expect(everything).not.toContain(fragment);
  }
}
/**
 * Replaces the browser geolocation with a deterministic answer: permission denied, a position that is
 * unavailable (also what a timeout reads as), a request that never answers (the locating state), or a fixed fix.
 * `accuracy: -1` is a fix with no usable accuracy value (JSON cannot carry NaN into the page). Synthetic coordinates only.
 */
export async function stubGeolocation(
  page: Page,
  answer:
    | "denied"
    | "unavailable"
    | "pending"
    | { readonly lat: number; readonly lng: number; readonly accuracy?: number },
): Promise<void> {
  await page.addInitScript((given) => {
    const geolocation = {
      getCurrentPosition: (
        success: (position: unknown) => void,
        failure: (error: unknown) => void,
      ) => {
        if (given === "pending") {
          // Never answers by itself; a test can answer later with `window.__answerLater()` (a precise fix).
          Reflect.set(window, "__answerLater", () =>
            success({ coords: { latitude: 23.87, longitude: 90.367, accuracy: 20 } }),
          );
          return;
        }
        if (given === "denied" || given === "unavailable") {
          failure({
            code: given === "denied" ? 1 : 2,
            PERMISSION_DENIED: 1,
            POSITION_UNAVAILABLE: 2,
            TIMEOUT: 3,
          });
        } else {
          // Default 20 m: a precise fix. Pass accuracy: 25_000 for the coarse desktop case (METRO-103).
          success({
            coords: { latitude: given.lat, longitude: given.lng, accuracy: given.accuracy ?? 20 },
          });
        }
      },
    };
    Object.defineProperty(navigator, "geolocation", { value: geolocation, configurable: true });
  }, answer);
}
