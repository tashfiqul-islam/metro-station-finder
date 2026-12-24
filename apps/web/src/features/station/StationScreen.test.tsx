import { baselineDataset, cardFare, findFare, stationId } from "@metro/core";
import type { StationDataset, StationId } from "@metro/core";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { COLD_GRAPH_MS } from "../../../test-support/lazy";
import { settleShell } from "../../../test-support/shell";
import { navigate, setRoutePaths } from "../../navigation";
import { AppShell } from "../../shell/AppShell";
import MapLayer from "../../shell/map/MapLayer";
import { NO_OVERLAY } from "../../shell/map/overlay";
import type { MapOverlay } from "../../shell/map/overlay";
import { MapOverlayContext } from "../../shell/map/overlay-context";
import StationScreen from "./StationScreen";

beforeAll(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  await settleShell();
}, COLD_GRAPH_MS);
beforeEach(() => {
  setRoutePaths(["/", "/fare", "/station"]);
  window.history.replaceState(null, "", "/station");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setRoutePaths([]);
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

const { stations } = baselineDataset;
/** A station of the line by name, so a fixture never names a station the line lacks. */
const idOf = (name: string): StationId => {
  const found = stations.find((station) => station.name === name);
  if (found === undefined) throw new Error(`no station named ${name}`);
  return found.id;
};

let lastOverlay: MapOverlay = NO_OVERLAY;

/** The screen inside the shell the way `AppRoutes` wires it, its overlay drawn by the shell's map layer. */
function Harness({
  station,
  dataset,
  initialSnap,
}: {
  readonly station?: StationId | "unknown";
  readonly dataset?: StationDataset;
  readonly initialSnap?: "peek" | "half" | "full";
}) {
  const [overlay, setOverlay] = useState<MapOverlay>(NO_OVERLAY);
  return (
    <AppShell
      map={<MapLayer overlay={overlay} />}
      {...(initialSnap === undefined ? {} : { initialSnap })}
    >
      <MapOverlayContext
        value={(next) => {
          lastOverlay = next;
          setOverlay(next);
        }}
      >
        <StationScreen
          params={station === undefined ? {} : { station }}
          {...(dataset === undefined ? {} : { dataset })}
        />
      </MapOverlayContext>
    </AppShell>
  );
}

function show(
  options: {
    readonly station?: StationId | "unknown";
    readonly dataset?: StationDataset;
    readonly initialSnap?: "peek" | "half" | "full";
  } = {},
) {
  lastOverlay = NO_OVERLAY;
  return render(<Harness {...options} />);
}

const snap = (): string | null | undefined =>
  document.querySelector(".app")?.getAttribute("data-snap");
const position = (): HTMLElement => screen.getByRole("group", { name: "Position on the line" });
const fareRows = (): HTMLAnchorElement[] => [
  ...document.querySelectorAll<HTMLAnchorElement>(".fares__row"),
];
const ends = (): { text: string | null; start: boolean }[] =>
  [...document.querySelectorAll(".nb__end")].map((node) => ({
    text: node.textContent,
    start: node.classList.contains("nb__end--start") && node.querySelector("svg") !== null,
  }));

test("planning#355, planning#359 the station page shows the Bangla name under the h1, marked as Bangla", () => {
  show({ station: idOf("Farmgate") });
  const farmgate = baselineDataset.stations.find((station) => station.name === "Farmgate");
  const bn = document.querySelector(".detail-head .station-bn");
  expect(bn?.textContent).toBe(farmgate?.bn);
  expect(bn?.getAttribute("lang")).toBe("bn");
});

test("planning#194 AC1 Farmgate: h1, Stop 11 of 16, both neighbours as links, the coordinates, highlighted on the map", () => {
  show({ station: idOf("Farmgate") });
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Farmgate");
  expect(screen.getByText("Stop 11 of 16").className).toBe("eyebrow");
  expect(document.querySelector(".roundel--xl")?.textContent).toBe("11");
  const links = within(position()).getAllByRole("link");
  expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
    ["Bijoy Sarani", "/station/bijoy-sharani"],
    ["Karwan Bazar", "/station/karwan-bazar"],
  ]);
  const current = position().querySelector('[aria-current="location"]');
  expect(current?.textContent).toBe("Farmgate");
  expect(current?.tagName).toBe("SPAN");
  expect(ends()).toEqual([
    { text: "Uttara North", start: true },
    { text: "Motijheel", start: false },
  ]);
  const info = document.querySelector("dl.info");
  expect(info?.querySelector("dt")?.textContent).toBe("Coordinates");
  // The station's own public coordinate, to five decimals.
  const farmgate = stations.find(({ name }) => name === "Farmgate");
  if (farmgate === undefined) throw new Error("no station named Farmgate");
  const { lat, lng } = farmgate.coordinate;
  expect(info?.querySelector("dd")?.textContent).toBe(`${lat.toFixed(5)}, ${lng.toFixed(5)}`);
  // No "From you" row (decision 3): the coordinate is the only fact.
  expect(info?.querySelectorAll("dt")).toHaveLength(1);
  expect(lastOverlay).toEqual({
    highlighted: [idOf("Farmgate")],
    position: null,
    trip: null,
    walk: null,
  });
  expect(
    screen.getByRole("application", { name: "Schematic map of MRT Line 6" }).textContent,
  ).toContain("Farmgate");
});

test("planning#194 AC1 a neighbour link opens that station's detail", () => {
  show({ station: idOf("Farmgate") });
  fireEvent.click(within(position()).getByRole("link", { name: "Karwan Bazar" }));
  expect(window.location.pathname + window.location.search).toBe("/station/karwan-bazar");
});

test.each([
  ["Uttara North", "Uttara Center", { text: "Motijheel", start: false }],
  ["Motijheel", "Bangladesh Secretariat", { text: "Uttara North", start: true }],
])(
  "planning#194 AC2 the terminus %s shows one neighbour and one end label pointing its way",
  (name, neighbour, end) => {
    show({ station: idOf(name) });
    expect(
      within(position())
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual([neighbour]);
    // The line's end mark takes the missing side; it is decoration only.
    const mark = position().querySelector(".nb__stop--end");
    expect(mark?.getAttribute("aria-hidden")).toBe("true");
    expect(ends()).toEqual([end]);
    expect(document.querySelector(".nb__end svg")).not.toBeNull();
  },
);

test.each([
  ["Set as origin", "/fare?from=farmgate"],
  ["Set as destination", "/fare?to=farmgate"],
])("planning#194 AC3 %s opens Route and fare with this station as that end only", (name, url) => {
  show({ station: idOf("Farmgate") });
  fireEvent.click(screen.getByRole("button", { name }));
  expect(window.location.pathname + window.location.search).toBe(url);
});

test("planning#194 AC4 Fares from here lists the 15 other stations in line order, each fare from findFare, each a link to the pair", () => {
  show({ station: idOf("Agargaon") });
  expect(screen.getByRole("heading", { level: 2, name: "Fares from here" })).toBeTruthy();
  const others = stations.filter((station) => station.id !== idOf("Agargaon"));
  const rows = fareRows();
  expect(rows).toHaveLength(15);
  rows.forEach((row, index) => {
    const other = others[index];
    if (other === undefined) throw new Error("more rows than stations");
    const quote = findFare(baselineDataset.fares, idOf("Agargaon"), other.id);
    if (quote.kind !== "fare") throw new Error("the bundled table has every pair");
    const { amount } = quote.fare;
    const card = cardFare(quote.fare).amount;
    expect(row.querySelector(".fares__name")?.textContent).toBe(other.name);
    expect(row.querySelector(".fares__bar")?.getAttribute("data-fare")).toBe(String(amount));
    expect(row.querySelector(".fares__value")?.textContent).toBe(
      `৳${amount} ${amount} taka With MRT or Rapid Pass ৳${card} ${card} taka`,
    );
    expect(row.querySelector(".fares__card [aria-hidden]")?.textContent).toBe(`৳${card}`);
    expect(row.getAttribute("href")).toBe(`/fare/agargaon/${other.id}`);
  });
  expect(document.querySelector(".along .footnote")?.textContent).toMatch(
    /^Lower figure: with MRT or Rapid Pass\. Fares as of: DTCA notice dated /u,
  );
  fireEvent.click(rows[0] ?? document.body);
  expect(window.location.pathname + window.location.search).toBe("/fare/agargaon/uttara-north");
});

/** The bundled data with one fare missing (`-1` is a malformed cell) and one cell set to zero. */
function withGaps(): StationDataset {
  const { order, amounts } = baselineDataset.fares;
  const changed = new Map([
    [`${idOf("Farmgate")}>${idOf("Pallabi")}`, -1],
    [`${idOf("Farmgate")}>${idOf("Shahbag")}`, 0],
  ]);
  return {
    ...baselineDataset,
    fares: {
      order,
      amounts: amounts.map((cells, row) =>
        cells.map((cell, column) => changed.get(`${order[row]}>${order[column]}`) ?? cell),
      ),
    },
  };
}

test("planning#194 AC4 a pair with no fare, or a zero, has no row; never a zero", () => {
  show({ station: idOf("Farmgate"), dataset: withGaps() });
  const names = fareRows().map((row) => row.querySelector(".fares__name")?.textContent);
  expect(names).toHaveLength(13);
  expect(names).not.toContain("Pallabi");
  expect(names).not.toContain("Shahbag");
  expect(names).toContain("Karwan Bazar");
  expect(document.querySelector('.fares__bar[data-fare="0"]')).toBeNull();
});

test("planning#194 AC5 Show on map from a full sheet drops it to peek, then focuses the map", () => {
  show({ station: idOf("Farmgate"), initialSnap: "full" });
  expect(snap()).toBe("full");
  // A hidden map (full sheet) cannot take focus: record the sheet snap at the moment focus is asked for.
  const snaps: (string | null | undefined)[] = [];
  const focus = vi.spyOn(SVGElement.prototype, "focus").mockImplementation(() => {
    snaps.push(snap());
  });
  act(() => {
    fireEvent.click(screen.getByRole("button", { name: "Show on map" }));
  });
  expect(snap()).toBe("peek");
  expect(snaps).toEqual(["peek"]);
  focus.mockRestore();
});

test("planning#194 AC5 Show on map at half puts focus on the map", () => {
  show({ station: idOf("Farmgate") });
  act(() => {
    fireEvent.click(screen.getByRole("button", { name: "Show on map" }));
  });
  expect(snap()).toBe("peek");
  expect(document.activeElement).toBe(
    screen.getByRole("application", { name: "Schematic map of MRT Line 6" }),
  );
});

test("planning#194 AC5 arriving with a peeking sheet opens it to half; another snap is left as it is", () => {
  show({ station: idOf("Farmgate"), initialSnap: "peek" });
  expect(snap()).toBe("half");
  cleanup();
  show({ station: idOf("Farmgate"), initialSnap: "full" });
  expect(snap()).toBe("full");
  cleanup();
  // The empty state is no station's arrival: the sheet stays where it is.
  show({ initialSnap: "peek" });
  expect(snap()).toBe("peek");
});

test("planning#194 AC5 a sheet the rider drops to peek on the screen stays there", () => {
  show({ station: idOf("Farmgate") });
  fireEvent.click(screen.getByRole("button", { name: "Make panel smaller" }));
  expect(snap()).toBe("peek");
});

test("planning#194 the Directions link opens Google Maps at the station only, in a new tab", () => {
  show({ station: idOf("Farmgate") });
  const link = screen.getByRole("link", { name: /^Directions in Google Maps/u });
  expect(link.getAttribute("href")).toBe(
    "https://www.google.com/maps/dir/?api=1&destination=Farmgate+Metro+Rail+Station&destination_place_id=ChIJMXAI4va5VTcRB5Z5EGPAczs&travelmode=walking",
  );
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  expect(link.textContent).toBe("Directions in Google Maps (opens in a new tab)");
});

test("planning#194 AC6 no station shows the empty state with a link to Nearby, and nothing on the map", () => {
  show();
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Station");
  expect(screen.getByText("Choose a station on the line")).toBeTruthy();
  const link = screen.getByRole("link", { name: "Go to Nearby" });
  expect(link.getAttribute("href")).toBe("/");
  expect(screen.queryByRole("group", { name: "Position on the line" })).toBeNull();
  expect(lastOverlay).toEqual(NO_OVERLAY);
  fireEvent.click(link);
  expect(window.location.pathname).toBe("/");
});

test("planning#194 AC6 an id the dataset lacks shows the empty state too", () => {
  show({ station: stationId("not-a-station") });
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Station");
});

test("planning#335 a link to a station the line lacks says so above the empty state, and the URL becomes /station", () => {
  window.history.replaceState(null, "", "/station/nowhere");
  const view = show({ station: "unknown" });
  const notice = screen.getByText("The link’s station isn’t on Line 6.").closest(".notice");
  expect(notice?.getAttribute("data-tone")).toBe("warn");
  expect(screen.getByText("Choose a station on the line")).toBeTruthy();
  expect(window.location.pathname).toBe("/station");
  // The URL now names no station: the notice stays until a station is shown.
  view.rerender(<Harness />);
  expect(screen.getByText("The link’s station isn’t on Line 6.")).toBeTruthy();
  view.rerender(<Harness station={idOf("Farmgate")} />);
  expect(screen.queryByText("The link’s station isn’t on Line 6.")).toBeNull();
  view.rerender(<Harness />);
  expect(screen.queryByText("The link’s station isn’t on Line 6.")).toBeNull();
});

test("planning#335 no station named shows the empty state with no notice", () => {
  show();
  expect(screen.queryByText("The link’s station isn’t on Line 6.")).toBeNull();
});

test("planning#194 Back on a first load goes to Nearby in the page, not a step out of the app", () => {
  const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
  show({ station: idOf("Farmgate") });
  const link = screen.getByRole("link", { name: "Back" });
  expect(link.getAttribute("href")).toBe("/");
  fireEvent.click(link);
  expect(back).not.toHaveBeenCalled();
  expect(window.location.pathname).toBe("/");
});

test("planning#194 Back after a deep link, a navigation and the browser's Back goes to Nearby, never out of the app", () => {
  // The deep-linked entry: made by the browser, so it carries no in-app depth.
  window.history.replaceState(null, "", "/station/farmgate");
  show({ station: idOf("Farmgate") });
  act(() => {
    navigate("/fare?from=farmgate");
  });
  // The browser's Back returns to the deep-linked entry and its own (empty) state.
  act(() => {
    window.history.replaceState(null, "", "/station/farmgate");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
  fireEvent.click(screen.getByRole("link", { name: "Back" }));
  expect(back).not.toHaveBeenCalled();
  expect(window.location.pathname + window.location.search).toBe("/");
});

test("planning#194 Back after an arrival inside the app goes back in history; a modified click is the browser's", () => {
  show({ station: idOf("Farmgate") });
  // A neighbour link is a navigation inside the app.
  fireEvent.click(within(position()).getByRole("link", { name: "Karwan Bazar" }));
  const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
  const link = screen.getByRole("link", { name: "Back" });
  expect(link.getAttribute("href")).toBe("/");
  const modified = fireEvent.click(link, { ctrlKey: true });
  expect(modified).toBe(true);
  expect(back).not.toHaveBeenCalled();
  const plain = fireEvent.click(link);
  expect(plain).toBe(false);
  expect(back).toHaveBeenCalledOnce();
});

test("planning#194 Tab order: Back, neighbours, Set as origin, Set as destination, Show on map, Directions, fares", () => {
  show({ station: idOf("Farmgate") });
  const panel = document.querySelector(".panel__body");
  const stops = [...(panel?.querySelectorAll<HTMLElement>("a[href], button") ?? [])].map(
    (node) => node.textContent,
  );
  expect(stops.slice(0, 7)).toEqual([
    "Back",
    "Bijoy Sarani",
    "Karwan Bazar",
    "Set as origin",
    "Set as destination",
    "Show on map",
    "Directions in Google Maps (opens in a new tab)",
  ]);
  expect(stops).toHaveLength(7 + 15);
});
