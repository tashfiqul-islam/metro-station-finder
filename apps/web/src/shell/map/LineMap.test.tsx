import { baselineDataset, stationId } from "@metro/core";
import type { Coordinate } from "@metro/core";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import type { BaseMap } from "../../adapters/maps/context";
import { mapCopy } from "./copy";
import * as labels from "./labels";
import { LineMap } from "./LineMap";

// Every render of the map calls the layout once: the spy counts renders.
vi.mock("./labels", async (importOriginal) => {
  const original = await importOriginal<typeof labels>();
  return { ...original, layoutLabels: vi.fn<typeof labels.layoutLabels>(original.layoutLabels) };
});
const renders = vi.mocked(labels.layoutLabels);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Report = (entries: readonly { readonly contentRect: DOMRect }[]) => void;

/** A ResizeObserver the test drives: `resize(w, h)` reports a size the way the browser does when the sheet moves. */
function stubResize(): (width: number, height: number) => void {
  const reports: Report[] = [];
  class Stub {
    constructor(callback: Report) {
      reports.push(callback);
    }
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  vi.stubGlobal("ResizeObserver", Stub);
  return (width, height) => {
    act(() => {
      for (const report of reports) report([{ contentRect: new DOMRect(0, 0, width, height) }]);
    });
  };
}
const karwan = stationId("karwan-bazar");
const farmgate = stationId("farmgate");
const ROUTE_START = { lat: 23.75, lng: 90.39 };

// Station points stand in for the rider's end and for the streets where Google's path stops.
const at = (name: string): Coordinate => {
  const found = baselineDataset.stations.find((stop) => stop.name === name);
  if (found === undefined) throw new Error(name);
  return found.coordinate;
};

const svg = (container: HTMLElement): SVGSVGElement => {
  const found = container.querySelector("svg.map");
  if (!(found instanceof SVGSVGElement)) throw new Error("no map");
  return found;
};

test("the map is one named application with a description and the fit view", () => {
  const { container } = render(<LineMap />);
  // happy-dom does not compute a name from an svg <title>; the real name is asserted in e2e/line-map.e2e.ts.
  const map = screen.getByRole("application");
  expect(container.querySelector("title#map-title")?.textContent).toBe(
    "Schematic map of MRT Line 6",
  );
  expect(map.getAttribute("viewBox")).toBe("100 70 470 880");
  expect(map.getAttribute("tabindex")).toBe("0");
  expect(map.querySelector("desc")?.textContent).toBe(
    "All 16 stations from Uttara North to Motijheel. The station list after the map names every station as text.",
  );
  expect(map.getAttribute("aria-labelledby")).toBe("map-title");
  expect(map.getAttribute("aria-describedby")).toBe("map-desc");
  expect(svg(container).querySelectorAll("circle.map__pin")).toHaveLength(16);
});

test("the map is the only tab stop and the station list names all 16 stations", () => {
  const { container } = render(<LineMap />);
  expect(container.querySelectorAll("[tabindex]")).toHaveLength(1);
  expect(container.querySelectorAll("a[href], input, select")).toHaveLength(0);
  // The only other controls are the three zoom buttons (LineMap.interact.test.tsx).
  expect(container.querySelectorAll("button")).toHaveLength(3);
  const list = screen.getByRole("list", { name: "Stations on MRT Line 6, north to south" });
  const items = within(list).getAllByRole("listitem");
  expect(items).toHaveLength(16);
  expect(items[0]?.textContent).toBe("Uttara North");
  expect(items[15]?.textContent).toBe("Motijheel");
});

test("at the fit view only the two termini are named; one zoom step names every station", () => {
  const { container } = render(<LineMap />);
  const pills = [...container.querySelectorAll("text.map__pill-text")].map((n) => n.textContent);
  expect(pills).toEqual(["Uttara North", "Motijheel"]);
  expect(container.querySelectorAll("text.map__label")).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
  expect(container.querySelectorAll("text.map__label")).toHaveLength(14);
  fireEvent.click(screen.getByRole("button", { name: "Show whole line" }));
  expect(container.querySelectorAll("text.map__label")).toHaveLength(0);
});

test("at rest no station is highlighted and nothing else is drawn", () => {
  const { container } = render(<LineMap />);
  expect(container.querySelector(".map__pin--hl")).toBeNull();
  expect(container.querySelector(".map__me")).toBeNull();
  expect(container.querySelector(".map__walk")).toBeNull();
  expect(container.querySelectorAll(".map__line--dim")).toHaveLength(0);
});

test("a highlighted station gets a halo, a larger pin, a pill and a list mark", () => {
  const { container } = render(<LineMap highlighted={[karwan, stationId("nowhere")]} />);
  expect(container.querySelectorAll(".map__pin--hl")).toHaveLength(1);
  expect(container.querySelector(".map__pin--hl")?.getAttribute("r")).toBe("7.5");
  expect(container.querySelector(".map__pin-halo")?.getAttribute("r")).toBe("15");
  expect([...container.querySelectorAll("text.map__pill-text")].map((n) => n.textContent)).toEqual([
    "Uttara North",
    "Karwan Bazar",
    "Motijheel",
  ]);
  expect(container.querySelector("desc")?.textContent).toContain("Highlighted: Karwan Bazar.");
  expect(screen.getByText("Karwan Bazar, highlighted").tagName).toBe("LI");
});

test("only the background and the dot grid sit behind the line", () => {
  const { container } = render(<LineMap />);
  expect(container.querySelectorAll("rect[class*=plane]")).toHaveLength(0);
  expect(
    [...container.querySelectorAll("svg.map > rect")].map((r) => r.getAttribute("class")),
  ).toEqual(["map__bg", null]);
});

test("pins, labels and the position keep a fixed size on screen: the group scale is map units per pixel", () => {
  const resize = stubResize();
  const { container } = render(
    <LineMap highlighted={[karwan]} position={{ lat: 23.75, lng: 90.39 }} />,
  );
  const scaleOfGroup = (selector: string): number => {
    const transform =
      container.querySelector(selector)?.parentElement?.getAttribute("transform") ?? "";
    return Number(/scale\(([\d.]+)\)/u.exec(transform)?.[1]);
  };
  // Before layout nothing is known: one unit per pixel.
  expect(scaleOfGroup(".map__pin")).toBe(1);
  // 390 px wide, 234 px high (the area above a half sheet on a phone): the 880-unit line is 0.266 px per unit.
  resize(390, 234);
  expect(scaleOfGroup(".map__pin")).toBeCloseTo(880 / 234, 3);
  expect(scaleOfGroup(".map__me")).toBeCloseTo(880 / 234, 3);
  expect(scaleOfGroup(".map__pill-text")).toBeCloseTo(880 / 234, 3);
  // The sheet moves to peek: the area grows and the group scale follows.
  resize(390, 530);
  expect(scaleOfGroup(".map__pin")).toBeCloseTo(880 / 530, 3);
  // Width limits a wide, short box the other way round.
  resize(200, 900);
  expect(scaleOfGroup(".map__pin")).toBeCloseTo(470 / 200, 3);
  // Zooming in keeps the pixel size: twice the zoom, half the units per pixel.
  fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
  expect(scaleOfGroup(".map__pin")).toBeCloseTo(470 / 200 / 1.5, 3);
});

test("pill labels at the south end move left and below so they stay on the canvas", () => {
  const { container } = render(
    <LineMap highlighted={[stationId("dhaka-university"), stationId("bangladesh-secretariat")]} />,
  );
  // Each pill is in pixels from its stop (the group translate, at one unit per pixel before layout).
  const rects = [...container.querySelectorAll("rect.map__pill")].map((r) => {
    const origin = /translate\(([\d.-]+) /u.exec(r.parentElement?.getAttribute("transform") ?? "");
    return {
      x: Number(origin?.[1]) + Number(r.getAttribute("x")),
      width: Number(r.getAttribute("width")),
    };
  });
  expect(rects).toHaveLength(4);
  for (const { x, width } of rects) {
    expect(x).toBeGreaterThan(100);
    expect(x + width).toBeLessThan(570);
  }
});

test("halo labels follow their placement (right, left, below)", () => {
  const { container } = render(<LineMap />);
  fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
  const anchors = Object.fromEntries(
    [...container.querySelectorAll("text.map__label")].map((n) => [
      n.textContent,
      n.getAttribute("text-anchor"),
    ]),
  );
  expect(anchors["Pallabi"]).toBe("start");
  expect(anchors["Dhaka University"]).toBe("end");
  expect(anchors["Bangladesh Secretariat"]).toBe("middle");
});

test("a user position and a walk path are drawn and described, from props only", () => {
  const { container } = render(
    <LineMap
      highlighted={[karwan]}
      position={{ lat: 23.75, lng: 90.39 }}
      walk={[
        { lat: 23.75, lng: 90.39 },
        { lat: 23.751353, lng: 90.392977 },
      ]}
    />,
  );
  expect(container.querySelector(".map__me")?.getAttribute("r")).toBe("8");
  expect(container.querySelector(".map__me-pulse")).not.toBeNull();
  expect(container.querySelector("polyline.map__walk")?.getAttribute("stroke-width")).toBe("7");
  const description = container.querySelector("desc")?.textContent ?? "";
  expect(description).toContain("Your position is shown.");
  expect(description).toContain("A dashed walking path is drawn.");
});

test("a car route is drawn solid and described as one", () => {
  const { container } = render(
    <LineMap
      highlighted={[karwan]}
      origin={ROUTE_START}
      walk={[ROUTE_START, at("Pallabi")]}
      drive
    />,
  );
  const route = container.querySelector("polyline.map__walk--drive");
  expect(route?.getAttribute("stroke-width")).toBe("6");
  expect(
    container.querySelector("polyline.map__walk-casing--drive")?.getAttribute("stroke-width"),
  ).toBe("10");
  expect(container.querySelector("desc")?.textContent).toContain("A solid car route is drawn.");
});

test("in the directions view the fit button frames the route again after a zoom", () => {
  const { container } = render(<LineMap highlighted={[karwan]} origin={ROUTE_START} />);
  const framed = svg(container).getAttribute("viewBox");
  fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
  expect(svg(container).getAttribute("viewBox")).not.toBe(framed);
  fireEvent.click(screen.getByRole("button", { name: mapCopy.fitRoute }));
  expect(svg(container).getAttribute("viewBox")).toBe(framed);
});

test("a walk of fewer than two points draws no path", () => {
  const { container } = render(<LineMap walk={[{ lat: 23.75, lng: 90.39 }]} />);
  expect(container.querySelector(".map__walk")).toBeNull();
});

test("a trip dims the line and draws the stretch between two stations, either way round", () => {
  const forward = render(<LineMap trip={{ from: farmgate, to: karwan }} />);
  const first = forward.container.querySelectorAll("polyline.map__line:not(.map__line--dim)");
  expect(forward.container.querySelectorAll(".map__line--dim")).toHaveLength(1);
  expect(first).toHaveLength(1);
  expect(first[0]?.getAttribute("stroke-width")).toBe("8");
  expect(first[0]?.getAttribute("points")?.split(" ")).toHaveLength(2);
  expect(forward.container.querySelector("desc")?.textContent).toContain(
    "Trip from Farmgate to Karwan Bazar.",
  );
  forward.unmount();
  const back = render(<LineMap trip={{ from: karwan, to: farmgate }} />);
  expect(back.container.querySelector("desc")?.textContent).toContain(
    "Trip from Karwan Bazar to Farmgate.",
  );
});

test("a trip with an unknown station is ignored", () => {
  const { container } = render(<LineMap trip={{ from: farmgate, to: stationId("nowhere") }} />);
  expect(container.querySelectorAll(".map__line--dim")).toHaveLength(0);
  expect(container.querySelector("desc")?.textContent).not.toContain("Trip");
});

test("the map carries no style attribute and makes no network request", () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  const { container } = render(
    <LineMap
      highlighted={[karwan]}
      position={{ lat: 23.75, lng: 90.39 }}
      trip={{ from: farmgate, to: karwan }}
    />,
  );
  expect(container.querySelectorAll("[style]")).toHaveLength(0);
  expect(fetchSpy).not.toHaveBeenCalled();
  fetchSpy.mockRestore();
});

test("the first render already uses the box's size, before any observer report", () => {
  // WebKit reports a first size a frame late: the box is read when the map mounts, so no frame has labels at the
  // wrong size. The stub never reports.
  stubResize();
  const rect = vi
    .spyOn(Element.prototype, "getBoundingClientRect")
    .mockReturnValue(new DOMRect(0, 0, 390, 234));
  const { container } = render(<LineMap />);
  const transform = container.querySelector(".map__pin")?.parentElement?.getAttribute("transform");
  rect.mockRestore();
  expect(Number(/scale\(([\d.]+)\)/u.exec(transform ?? "")?.[1])).toBeCloseTo(880 / 234, 3);
});

test("a size that rounds to the same pixels does not render the map again", () => {
  const resize = stubResize();
  render(<LineMap />);
  resize(390, 234);
  const settled = renders.mock.calls.length;
  // A sheet drag reports a size on every frame: the same whole pixels are the same state.
  resize(390.2, 233.8);
  resize(390, 234);
  expect(renders.mock.calls.length).toBe(settled);
  resize(390, 235);
  expect(renders.mock.calls.length).toBe(settled + 1);
});
test("the reported size decides where the end labels go: a short frame moves or drops what a tall one keeps", () => {
  const resize = stubResize();
  const { container } = render(<LineMap highlighted={[stationId("bangladesh-secretariat")]} />);
  const pills = (): Record<string, string | null> =>
    Object.fromEntries(
      [...container.querySelectorAll("rect.map__pill")].map((r) => [
        r.parentElement?.querySelector("text")?.textContent ?? "",
        `${r.getAttribute("x")},${r.getAttribute("y")}`,
      ]),
    );
  resize(1500, 2640);
  const tall = pills();
  // With room (a third of a map unit per pixel), every pill is on its own side: Motijheel (right) is at 14,-12.
  expect(tall["Motijheel"]).toBe("14,-12");
  expect(tall["Bangladesh Secretariat"]?.endsWith(",20")).toBe(true);
  resize(390, 900);
  const short = pills();
  // The marked station keeps its side; the terminus beside it moves to another or is not drawn.
  expect(short["Bangladesh Secretariat"]).toBe(tall["Bangladesh Secretariat"]);
  expect(short["Motijheel"]).not.toBe(tall["Motijheel"]);
});

const linkCount = (container: HTMLElement): number =>
  container.querySelectorAll(".map__walk-link").length;

/** The mark at the rider's end, then the station's. */
function endMarks(reversed: boolean): readonly string[] {
  const { container, unmount } = render(
    <LineMap highlighted={[karwan]} origin={ROUTE_START} reversed={reversed} />,
  );
  const marks = [".map__place", ".map__pin--hl"].map((mark) =>
    ["start", "end"]
      .filter((kind) => container.querySelector(mark)?.classList.contains(`map__end--${kind}`))
      .join(),
  );
  unmount();
  return marks;
}

test("the two marks follow the direction the route runs", () => {
  expect(endMarks(false)).toEqual(["start", "end"]);
  expect(endMarks(true)).toEqual(["end", "start"]);
});

test("a link joins each route end that stops short of its mark, and none that reaches it", () => {
  const station = at("Karwan Bazar");
  const far = at("Uttara North");
  const draw = (walk: readonly Coordinate[], reversed: boolean): number => {
    const { container, unmount } = render(
      <LineMap highlighted={[karwan]} origin={far} walk={walk} reversed={reversed} />,
    );
    const count = linkCount(container);
    unmount();
    return count;
  };
  expect(draw([far, station], false)).toBe(0);
  expect(draw([station, far], true)).toBe(0);
  const nearPlace = at("Pallabi");
  const nearStation = at("Bijoy Sarani");
  expect(draw([nearPlace, nearStation], false)).toBe(2);
  expect(draw([nearStation, nearPlace], true)).toBe(2);
});

test("on the schematic the station of a route keeps its name when the rider zooms in", () => {
  const resize = stubResize();
  const { container } = render(
    <LineMap highlighted={[stationId("uttara-north")]} origin={ROUTE_START} />,
  );
  resize(390, 300);
  const name = (): string | null | undefined =>
    container.querySelector(".map__end-name")?.textContent;
  expect(name()).toBe("Uttara North");
  for (let press = 0; press < 6; press += 1)
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
  expect(name()).toBe("Uttara North");
});

test("a frame too short for the name of a route's station leaves it out", () => {
  const resize = stubResize();
  const { container } = render(<LineMap highlighted={[karwan]} origin={ROUTE_START} />);
  expect(container.querySelector(".map__end-name")).not.toBeNull();
  resize(390, 40);
  expect(container.querySelector(".map__end-name")).toBeNull();
});

const controlNames = (): (string | null)[] =>
  screen.queryAllByRole("button").map((button) => button.getAttribute("aria-label"));

const none = (): void => {};

test("a short map drops the fit button, then the zoom buttons, before they reach Google's terms", () => {
  const resize = stubResize();
  const pane = document.createElement("div");
  const base: BaseMap = {
    pane: () => pane,
    place: ({ lat, lng }) => ({ x: lng, y: -lat }),
    zoom: () => 12,
    framed: () => true,
    subscribe: () => none,
    setTheme: none,
    panBy: none,
    zoomBy: none,
    fit: none,
    frame: none,
    destroy: none,
  };
  const { rerender } = render(<LineMap base={base} />);
  const all = ["Zoom in", "Zoom out", "Show whole line"];
  // Not measured yet: all of them.
  expect(controlNames()).toEqual(all);
  resize(360, 148);
  expect(controlNames()).toEqual(all);
  resize(360, 147);
  expect(controlNames()).toEqual(all.slice(0, 2));
  resize(360, 104);
  expect(controlNames()).toEqual(all.slice(0, 2));
  resize(360, 103);
  expect(controlNames()).toEqual([]);
  // The schematic has no Google marks: it keeps all of them at any height.
  rerender(<LineMap />);
  expect(controlNames()).toEqual(all);
});
