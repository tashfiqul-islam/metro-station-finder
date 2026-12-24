import type { Page } from "@playwright/test";

import { isRecord } from "../scripts/lib/guards";
import { GOOGLE_HOSTS, expect } from "./fixtures";

/**
 * A fake of the Maps JavaScript API. `page.route` serves it at Google's real script URL, so the browser still checks
 * that URL against the enforced `script-src`; every other Google host is aborted and recorded, so a test run never
 * reaches Google. It records each request the app makes. What Google itself answers is checked only by hand.
 * Coordinates are synthetic and the key is fake.
 */

/** The Maps script's URL. To know the script was asked for, start `page.waitForRequest(MAPS_SCRIPT)` before the action. */
export const MAPS_SCRIPT = "https://maps.googleapis.com/maps/api/js*";

export interface StubOptions {
  /** Abort the Maps script itself (a blocked or failed load). */
  readonly scriptFails?: boolean;
  /**
   * Hold the Maps script until the test calls `releaseScript`. The test, not a timer, decides when the load completes.
   * It is also let go when the page closes.
   */
  readonly holdScript?: boolean;
  /** `computeRoutes` stays in flight until the test calls `releaseRoute`. */
  readonly holdRoute?: boolean;
  /** `fetchFields` rejects with an error whose message carries a coordinate. */
  readonly fetchFails?: boolean;
  /** `fetchAutocompleteSuggestions` rejects with an error whose message carries a key. */
  readonly suggestFails?: boolean;
  /** `fetchAutocompleteSuggestions` answers with no suggestion at all. */
  readonly emptySuggestions?: boolean;
  /** `computeRoutes` rejects with an error whose message carries a key. */
  readonly routeFails?: boolean;
  /** The `Map` constructor throws an error whose message carries a key. */
  readonly mapThrows?: boolean;
  /** The map's first `idle` waits until the test calls `releaseIdle`. */
  readonly holdIdle?: boolean;
  /** The map reports `idle` but never `tilesloaded`, as when an ad blocker blocks every tile. */
  readonly blockTiles?: boolean;
  /**
   * The overlay's `onAdd` and first `draw` wait until the test calls `releaseOverlay`: Google calls `onAdd` some time
   * after `setMap`, so a map can report idle before the marks have a pane.
   */
  readonly holdOverlay?: boolean;
  /** The map's frame holds a tab stop, as Google's map div and attribution links do on the live map. */
  readonly focusableMap?: boolean;
  /**
   * `fitBounds`, `setZoom` and `panBy` scale and move the camera as Google's do. Off, the camera stays and the call is
   * only recorded.
   */
  readonly movingCamera?: boolean;
}

/** One `google.maps.Map` the page made, as the stub saw it. */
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
  /** Every base map made, in order. */
  readonly maps: readonly MapRecord[];
  /** Each camera move the app made, in order: `panBy` and `fitBounds` (Google may animate them) or `moveCamera`. */
  readonly camera: readonly string[];
  /** Each `fitBounds` call, in order: what it framed and the room it had. */
  readonly fits: readonly FitRecord[];
}

/** One `fitBounds` call as the stub saw it. */
export interface FitRecord {
  readonly north: number;
  readonly south: number;
  readonly east: number;
  readonly west: number;
  /** The room in CSS pixels: the smaller of the map's width and height less the padding. With none, Google's camera jumps away. */
  readonly room: number;
}

/**
 * Where the synthetic places are: near each end of the line, and one in the open Atlantic, far outside the Dhaka area.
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
 * The stub's script. A query that contains a spot's name lists "<Spot> Area" there, then "Second suggestion" (near
 * Uttara) and "Third suggestion" (near Motijheel); any other query lists only the last two. Session tokens carry a
 * serial number, so a test can see which requests shared one.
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
  // The map records its options and calls, reports idle and then tilesloaded, and draws, as Google does, an overlay
  // pane that panBy moves without a redraw and Google's attribution at its bottom corners. The projection is linear.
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
      // Google writes an inline position and overflow on the map's element, which override the stylesheet's.
      place(element, { position: "relative", overflow: "hidden" });
      // Google writes backgroundColor inline on its frame, once, at creation; it shows through the seams between tiles.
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
        // The terms are a row 14 px high, as on the live map; the logo is taller. Plain text here: the tab stops of
        // Google's own links can be counted only by hand on the live map.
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
    // Both move the pane by the same pixels; the recorded name tells a test which one the app used. The centre is
    // clamped to restriction.latLngBounds; Google is stricter and keeps the whole view inside it.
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
          // The path as Google gives it (LatLngAltitude getters), with one bend so a drawn route is not merely the
          // straight line. Derived from the request, never a real street.
          const { origin, destination } = request;
          const point = (lat, lng) => ({ get lat() { return lat; }, get lng() { return lng; }, altitude: 0 });
          const path = [
            point(origin.lat, origin.lng),
            point(origin.lat, destination.lng),
            point(destination.lat, destination.lng),
          ];
          // A car route has its own numbers, so a test can tell the modes apart.
          if (request.travelMode === "DRIVING") {
            return { routes: [{ distanceMeters: 2600, durationMillis: 360000, path }] };
          }
          return { routes: [{ distanceMeters: 1234, durationMillis: 900000, path }] };
        },
      },
    },
  };
  google.maps.version = "3.66.stub";
  // Recorded when the promise resolves: a test that sees the name knows the app holds the library.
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
 * Pages a service worker may control. In WebKit, route stubs are not applied to such a page and the real Maps script
 * would load, so the helpers that touch the place search refuse to run on one.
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

/** The one search field of Nearby, for stations and places. */
export const placeSearch = (page: Page) => {
  noGoogleHere(page);
  return page.getByRole("combobox", { name: "Search a place or station", exact: true });
};

/** Opens the search from the directions view, where it is not drawn: presses the start or end field. Does nothing at rest. */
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
   * Resolves once a `computeRoutes` call has answered. Under load the adapter chunk and the script can take over 5 s,
   * so only the test timeout bounds it.
   */
  routed(): Promise<void>;
  /** Lets a held map report idle now. A no-op when not held. */
  releaseIdle(): Promise<void>;
  /** Lets a held overlay be added and drawn now. A no-op when not held. */
  releaseOverlay(): Promise<void>;
  /** Resolves once a map has reported idle. */
  idled(): Promise<void>;
  /**
   * Resolves once the page holds the three libraries. The page shows nothing while they load, and under load that can
   * take over 5 s, so only the test timeout bounds it.
   */
  loaded(): Promise<void>;
  /** Calls `window.gm_authFailure`, as Google does when it refuses the key. */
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
 * A web-vitals report holds one legitimate number, `value`, which could contain a coordinate fragment by chance. Only
 * that number is masked, and only in /api/vitals bodies.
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
  // The page sends its own web-vitals reports at any moment. They are checked below, but only the probe is counted.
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
    // The offshore spot. A bare "-30" would also match dates and ids, so the pair is matched with its separator.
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
 * Replaces the browser geolocation with a fixed answer: permission denied, position unavailable (also what a timeout
 * reads as), no answer yet (the locating state), or a fix. `accuracy: -1` is a fix with no usable accuracy value.
 * Synthetic coordinates only.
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
          // Default 20 m, a precise fix; pass 25_000 for the coarse desktop case.
          success({
            coords: { latitude: given.lat, longitude: given.lng, accuracy: given.accuracy ?? 20 },
          });
        }
      },
    };
    Object.defineProperty(navigator, "geolocation", { value: geolocation, configurable: true });
  }, answer);
}
