import { stationId } from "@metro/core";
import type { Station, StationDataset, StationId } from "@metro/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { stubMatchMedia } from "../../../test-support/match-media";
import { settleShell } from "../../../test-support/shell";
import { setRoutePaths } from "../../navigation";
import { AppShell } from "../../shell/AppShell";
import { MapOverlayContext } from "../../shell/map/overlay-context";
import { fareCopy } from "./copy";
import FareScreen from "./FareScreen";

const COLD_GRAPH_MS = 30_000;
beforeAll(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  // The toast view is a lazy shell part: loaded here so a test waits only for what it checks.
  await import("../../shell/toast-view");
  await settleShell();
}, COLD_GRAPH_MS);
beforeEach(() => {
  setRoutePaths(["/", "/fare"]);
  window.history.replaceState(null, "", "/fare");
  stubMatchMedia(() => false);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setRoutePaths([]);
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

/** A synthetic line of 16 made-up stops (placeholder coordinate, never a real place); a fare of 10 per stop plus 10. */
const COUNT = 16;
const stations: Station[] = Array.from({ length: COUNT }, (_, index) => ({
  id: stationId(`stop-${index + 1}`),
  name: `Station ${index + 1}`,
  coordinate: { lat: 0, lng: 0 },
  aliases: [],
  maps: { name: "Synthetic", placeId: "synthetic" },
}));
const dataset: StationDataset = {
  version: "synthetic",
  source: "test",
  stations,
  fares: {
    order: stations.map(({ id }) => id),
    amounts: stations.map((_, row) =>
      stations.map((__, column) => (row === column ? 0 : 10 + 10 * Math.abs(row - column))),
    ),
  },
};
/** The id of stop `n` (1-based). */
const stop = (n: number): StationId => stationId(`stop-${n}`);

/** The track is 150 px wide from x = 0, so stop n (1-based) sits at x = (n - 1) * 10. */
const TRACK = { left: 0, width: 150 };
const xOf = (n: number): number => (n - 1) * 10;

function show(params: { readonly from?: StationId; readonly to?: StationId } = {}): HTMLElement {
  render(
    <AppShell>
      <MapOverlayContext value={vi.fn<() => void>()}>
        <FareScreen params={params} dataset={dataset} />
      </MapOverlayContext>
    </AppShell>,
  );
  const area = document.querySelector<HTMLElement>(".scrub__area");
  if (area === null) throw new Error("no scrubber track");
  vi.spyOn(area, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ x: TRACK.left, y: 0, width: TRACK.width, height: 92 }),
  );
  return area;
}

const slider = (name: string): HTMLElement => screen.getByRole("slider", { name });
const hint = (): string => document.querySelector(".scrub__hint")?.textContent ?? "";
const toastText = (): string => document.querySelector(".toast")?.textContent ?? "";
const pointer = { pointerType: "touch", button: 0, isPrimary: true } as const;

test("planning#191 AC1 on the empty screen a tap at stop 5 sets From, a tap at stop 13 sets To; the hint and the ticket follow", async () => {
  const area = show();
  expect(hint()).toBe(fareCopy.scrubHint);
  expect(screen.queryAllByRole("slider")).toEqual([]);
  await act(async () => {
    fireEvent.pointerDown(area, { ...pointer, pointerId: 1, clientX: xOf(5) });
  });
  expect(screen.getByRole("button", { name: "From: Station 5" })).toBeTruthy();
  expect(toastText()).toContain(fareCopy.originSet("Station 5"));
  fireEvent.pointerUp(area, { ...pointer, pointerId: 1, clientX: xOf(5) });
  await act(async () => {
    fireEvent.pointerDown(area, { ...pointer, pointerId: 2, clientX: xOf(13) });
  });
  expect(screen.getByRole("button", { name: "To: Station 13" })).toBeTruthy();
  expect(toastText()).toContain(fareCopy.destinationSet("Station 13"));
  expect(hint()).toBe("8 stops");
  expect(document.querySelector(".ticket")?.textContent).toContain("8 stops");
  expect(slider("From").getAttribute("aria-valuenow")).toBe("5");
  expect(slider("To").getAttribute("aria-valuenow")).toBe("13");
  const fill = document.querySelector(".scrub__fill");
  expect([fill?.getAttribute("data-a"), fill?.getAttribute("data-b")]).toEqual(["4", "12"]);
  // The ticks strictly inside the trip are marked.
  expect(document.querySelectorAll(".scrub__tick").length).toBe(COUNT);
  expect(document.querySelectorAll(".scrub__tick[data-in]").length).toBe(7);
});

test("planning#191 with To set alone a tap sets From", () => {
  const area = show({ to: stop(9) });
  fireEvent.pointerDown(area, { ...pointer, pointerId: 1, clientX: xOf(2) });
  expect(screen.getByRole("button", { name: "From: Station 2" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "To: Station 9" })).toBeTruthy();
});

test("planning#191 AC2 slider keys move a handle one stop, one stop back, to stop 1 and to the last stop; value and text follow", () => {
  show({ from: stop(5), to: stop(13) });
  const from = slider("From");
  expect(from.getAttribute("aria-valuemin")).toBe("1");
  expect(from.getAttribute("aria-valuemax")).toBe(String(COUNT));
  expect(from.getAttribute("aria-valuetext")).toBe("Station 5");
  expect(from.tabIndex).toBe(0);
  const read = () => [from.getAttribute("aria-valuenow"), from.getAttribute("aria-valuetext")];
  fireEvent.keyDown(from, { key: "ArrowRight" });
  expect(read()).toEqual(["6", "Station 6"]);
  fireEvent.keyDown(from, { key: "ArrowLeft" });
  expect(read()).toEqual(["5", "Station 5"]);
  fireEvent.keyDown(from, { key: "Home" });
  expect(read()).toEqual(["1", "Station 1"]);
  fireEvent.keyDown(from, { key: "End" });
  expect(read()).toEqual([String(COUNT), `Station ${COUNT}`]);
  // Another key is not the slider's; a key move shows no toast.
  fireEvent.keyDown(from, { key: "a" });
  expect(read()).toEqual([String(COUNT), `Station ${COUNT}`]);
  expect(toastText()).toBe("");
  fireEvent.keyDown(slider("To"), { key: "ArrowUp" });
  expect(slider("To").getAttribute("aria-valuenow")).toBe("14");
  expect(screen.getByRole("button", { name: "From: Station 16" })).toBeTruthy();
});

test("planning#191 AC3 a drag captures the nearer handle, follows the pointer, stays on the line, ignores a second pointer, snaps on release and toasts once", async () => {
  const area = show({ from: stop(5), to: stop(13) });
  const capture = vi.spyOn(area, "setPointerCapture");
  fireEvent.pointerDown(area, { ...pointer, pointerId: 1, clientX: xOf(12) });
  expect(capture).toHaveBeenCalledWith(1);
  expect(area.hasAttribute("data-dragging")).toBe(true);
  const to = slider("To");
  expect(to.getAttribute("aria-valuenow")).toBe("12");
  // Past the end of the track: the handle stops at the last stop.
  fireEvent.pointerMove(area, { ...pointer, pointerId: 1, clientX: 1000 });
  expect(to.getAttribute("aria-valuenow")).toBe(String(COUNT));
  expect(to.style.getPropertyValue("--pos")).toBe("100%");
  // A second finger neither grabs nor moves anything.
  fireEvent.pointerDown(area, { ...pointer, pointerId: 2, clientX: xOf(1), isPrimary: false });
  fireEvent.pointerMove(area, { ...pointer, pointerId: 2, clientX: xOf(1) });
  fireEvent.pointerUp(area, { ...pointer, pointerId: 2, clientX: xOf(1) });
  expect(slider("From").getAttribute("aria-valuenow")).toBe("5");
  expect(area.hasAttribute("data-dragging")).toBe(true);
  // Between ticks 8 and 9, nearer 8: the handle follows the pointer exactly and the end snaps to stop 8.
  fireEvent.pointerMove(area, { ...pointer, pointerId: 1, clientX: 74 });
  expect(to.style.getPropertyValue("--pos")).toBe(`${(74 / 150) * 100}%`);
  expect(to.getAttribute("aria-valuenow")).toBe("8");
  expect(toastText()).toBe("");
  // The screen's ends (and so the URL) change once, on release, not at each stop.
  expect(screen.getByRole("button", { name: "To: Station 13" })).toBeTruthy();
  await act(async () => {
    fireEvent.pointerUp(area, { ...pointer, pointerId: 1, clientX: 74 });
  });
  expect(to.getAttribute("aria-valuenow")).toBe("8");
  expect(to.getAttribute("data-pos")).toBe("7");
  expect(to.hasAttribute("style")).toBe(false);
  expect(area.hasAttribute("data-dragging")).toBe(false);
  expect(screen.getByRole("button", { name: "To: Station 8" })).toBeTruthy();
  expect(document.querySelectorAll(".toast")).toHaveLength(1);
  expect(toastText()).toContain(fareCopy.destinationSet("Station 8"));
  // Undo puts the end back where the drag began.
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  });
  expect(screen.getByRole("button", { name: "To: Station 13" })).toBeTruthy();
});

test("planning#191 AC3 a drag back to where it began shows no toast; a cancelled drag puts the handle back", () => {
  const area = show({ from: stop(5), to: stop(13) });
  vi.spyOn(area, "setPointerCapture");
  fireEvent.pointerDown(area, { ...pointer, pointerId: 1, clientX: xOf(4) });
  expect(slider("From").getAttribute("aria-valuenow")).toBe("4");
  fireEvent.pointerMove(area, { ...pointer, pointerId: 1, clientX: xOf(5) });
  fireEvent.pointerUp(area, { ...pointer, pointerId: 1, clientX: xOf(5) });
  expect(toastText()).toBe("");
  fireEvent.pointerDown(area, { ...pointer, pointerId: 3, clientX: xOf(2) });
  expect(slider("From").getAttribute("aria-valuenow")).toBe("2");
  fireEvent.pointerCancel(area, { ...pointer, pointerId: 3 });
  expect(slider("From").getAttribute("aria-valuenow")).toBe("5");
  expect(slider("From").hasAttribute("style")).toBe(false);
  expect(toastText()).toBe("");
});

test("planning#191 a mouse button other than the main one does nothing; a move with no drag does nothing", () => {
  const area = show({ from: stop(5), to: stop(13) });
  fireEvent.pointerDown(area, { pointerType: "mouse", button: 2, pointerId: 1, clientX: xOf(1) });
  fireEvent.pointerMove(area, { pointerType: "mouse", button: 0, pointerId: 1, clientX: xOf(1) });
  fireEvent.pointerUp(area, { pointerType: "mouse", button: 0, pointerId: 1, clientX: xOf(1) });
  expect(slider("From").getAttribute("aria-valuenow")).toBe("5");
  expect(area.hasAttribute("data-dragging")).toBe(false);
});

test("planning#191 the end labels are the termini of the line, hidden from assistive technology", () => {
  show();
  const ends = document.querySelector(".scrub__ends");
  expect(ends?.getAttribute("aria-hidden")).toBe("true");
  expect([...(ends?.children ?? [])].map((each) => each.textContent)).toEqual([
    "Station 1",
    `Station ${COUNT}`,
  ]);
  expect(document.querySelectorAll("[style]")).toHaveLength(0);
});

type Params = { readonly from?: StationId; readonly to?: StationId };

/**
 * The route's params as the app hands them over, with a seam: while `echo` holds a pair, the next key press also
 * delivers it as params, in the same render as the change the key makes.
 */
function Echoing({ echo }: { readonly echo: { current: Params | null } }) {
  const [params, setParams] = useState<Params>({ from: stop(5), to: stop(13) });
  useEffect(() => {
    const send = () => {
      if (echo.current !== null) setParams(echo.current);
    };
    document.addEventListener("keydown", send, true);
    return () => document.removeEventListener("keydown", send, true);
  }, [echo]);
  return <FareScreen params={params} dataset={dataset} />;
}

test("planning#191 a stale echo of the screen's own URL write does not bring back an end it has moved on from", () => {
  const echo: { current: Params | null } = { current: null };
  render(
    <AppShell>
      <MapOverlayContext value={vi.fn<() => void>()}>
        <Echoing echo={echo} />
      </MapOverlayContext>
    </AppShell>,
  );
  const to = slider("To");
  fireEvent.keyDown(to, { key: "ArrowRight" });
  expect(window.location.pathname + window.location.search).toBe("/fare/stop-5/stop-14");
  // The echo of that write arrives only with the next key, after the screen has moved To on to stop 15.
  echo.current = { from: stop(5), to: stop(14) };
  fireEvent.keyDown(to, { key: "ArrowRight" });
  expect(to.getAttribute("aria-valuenow")).toBe("15");
  expect(screen.getByRole("button", { name: "To: Station 15" })).toBeTruthy();
  expect(window.location.pathname + window.location.search).toBe("/fare/stop-5/stop-15");
  // A pair the screen did not write is still news: an incoming id sets its end.
  echo.current = { from: stop(2), to: stop(15) };
  fireEvent.keyDown(to, { key: "a" });
  expect(screen.getByRole("button", { name: "From: Station 2" })).toBeTruthy();
});

test("planning#191 a second pointer neither taps nor drags", () => {
  const area = show();
  fireEvent.pointerDown(area, { ...pointer, pointerId: 2, clientX: xOf(3), isPrimary: false });
  expect(screen.queryAllByRole("slider")).toEqual([]);
});

test("planning#191 a drag whose capture is lost before release puts the handle back", () => {
  const area = show({ from: stop(5), to: stop(13) });
  vi.spyOn(area, "setPointerCapture");
  fireEvent.pointerDown(area, { ...pointer, pointerId: 1, clientX: xOf(12) });
  expect(slider("To").getAttribute("aria-valuenow")).toBe("12");
  fireEvent.lostPointerCapture(area, { pointerId: 1 });
  expect(slider("To").getAttribute("aria-valuenow")).toBe("13");
  expect(area.hasAttribute("data-dragging")).toBe(false);
  expect(toastText()).toBe("");
});
