import { baselineDataset } from "@metro/core";
import type { StationDataset, StationId } from "@metro/core";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { stubMatchMedia } from "../../../test-support/match-media";
import { settleShell } from "../../../test-support/shell";
import { setRoutePaths } from "../../navigation";
import { AppShell } from "../../shell/AppShell";
import { NO_OVERLAY } from "../../shell/map/overlay";
import type { MapOverlay } from "../../shell/map/overlay";
import { MapOverlayContext } from "../../shell/map/overlay-context";
import { fareCopy } from "./copy";
import { fareCell } from "./fare-bands";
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
  vi.useRealTimers();
  vi.unstubAllGlobals();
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

type Params = { readonly from?: StationId | "unknown"; readonly to?: StationId | "unknown" };
let lastOverlay: MapOverlay = NO_OVERLAY;

function Harness({
  params,
  dataset,
}: {
  readonly params: Params;
  readonly dataset?: StationDataset;
}) {
  return (
    <AppShell>
      <MapOverlayContext
        value={(overlay) => {
          lastOverlay = overlay;
        }}
      >
        <FareScreen params={params} {...(dataset === undefined ? {} : { dataset })} />
      </MapOverlayContext>
    </AppShell>
  );
}

function show(params: Params = {}, dataset?: StationDataset) {
  lastOverlay = NO_OVERLAY;
  return render(<Harness params={params} {...(dataset === undefined ? {} : { dataset })} />);
}

const end = (name: string): HTMLElement => screen.getByRole("button", { name });
const swapButton = (): HTMLButtonElement =>
  screen.getByRole<HTMLButtonElement>("button", { name: fareCopy.swap });
const combo = (): HTMLElement => screen.getByRole("combobox");
const ticket = (): HTMLElement | null => document.querySelector(".ticket");
const toastText = (): string => document.querySelector(".toast")?.textContent ?? "";
const snap = (): string | null | undefined =>
  document.querySelector(".app")?.getAttribute("data-snap");

async function pick(button: string, text: string): Promise<void> {
  fireEvent.click(end(button));
  fireEvent.change(combo(), { target: { value: text } });
  await act(async () => {
    fireEvent.keyDown(combo(), { key: "Enter" });
  });
}

test("planning#190 AC1 two different stations show the ticket with the fare, stops, terminus and roundels", () => {
  show({ from: idOf("Mirpur 11"), to: idOf("Shahbag") });
  expect(screen.getByRole("heading", { level: 1, name: "Route and fare" })).toBeTruthy();
  const card = ticket();
  expect(card?.textContent).toContain("Single journey");
  expect(card?.querySelector(".ticket__stops")?.textContent).toBe("8 stops");
  // findFare on the bundled table: Mirpur 11 (row 5) to Shahbag (column 13) is 50.
  expect(card?.querySelector(".ticket__amount")?.textContent).toBe("৳50 50 taka");
  expect(card?.querySelector(".ticket__amount .visually-hidden")?.textContent).toBe("50 taka");
  expect(card?.querySelector(".ticket__toward")?.textContent).toBe("Towards Motijheel");
  // planning#361: 10% off with a card (45), and 25% off rounded down to a multiple of 5 (37.5 to 35).
  expect(card?.querySelector(".fare-card")?.textContent).toBe("With MRT or Rapid Pass ৳45 45 taka");
  expect(card?.querySelector(".fare-card + .footnote")?.textContent).toBe(
    "Age 65 or over, or with a disability: ৳35 35 taka at the ticket office (25% off)",
  );
  expect(card?.textContent).not.toMatch(/No pass/u);
  const roundels = [...(card?.querySelectorAll(".roundel") ?? [])].map((node) => node.textContent);
  expect(roundels).toEqual(["05", "13"]);
  expect(card?.querySelector(".ticket__note")?.textContent).toMatch(
    /^Fares as of: DTCA notice dated /u,
  );
  expect(screen.getByRole("region", { name: "Single journey" })).toBe(card);
  // The ids are written back to the URL in place.
  expect(window.location.pathname + window.location.search).toBe("/fare/mirpur-11/shahbagh");
});

test("planning#190 AC1 a one-stop southbound trip says 1 stop and runs towards Motijheel; a northbound trip runs towards Uttara North and lists its stations in travel order", () => {
  show({ from: idOf("Pallabi"), to: idOf("Mirpur 11") });
  expect(ticket()?.querySelector(".ticket__toward")?.textContent).toBe("Towards Motijheel");
  expect(ticket()?.querySelector(".ticket__stops")?.textContent).toBe("1 stop");
  cleanup();
  show({ from: idOf("Shahbag"), to: idOf("Mirpur 11") });
  expect(ticket()?.querySelector(".ticket__toward")?.textContent).toBe("Towards Uttara North");
  // In travel order, folded: the first two, "Show 5 more", the last two.
  const names = [...document.querySelectorAll(".along__name")].map((node) => node.textContent);
  expect(names).toEqual(["Shahbag", "Karwan Bazar", "Mirpur 10", "Mirpur 11"]);
  expect(screen.getByRole("button", { name: "Show 5 more" })).toBeTruthy();
});

test("planning#190 AC3 nothing picked: both ends read Choose station, swap is disabled, no ticket or notice", () => {
  show();
  expect(end("From: Choose station").getAttribute("aria-haspopup")).toBe("listbox");
  expect(end("To: Choose station")).toBeTruthy();
  expect(swapButton().disabled).toBe(true);
  expect(ticket()).toBeNull();
  expect(document.querySelector(".notice")).toBeNull();
  expect(document.querySelector(".along")).toBeNull();
  expect(window.location.search).toBe("");
  expect(lastOverlay).toEqual({ highlighted: [], position: null, trip: null, walk: null });
});

test("planning#190 AC3 only From set: no ticket, swap still disabled, the map highlights From alone", () => {
  show({ from: idOf("Farmgate") });
  expect(end("From: Farmgate")).toBeTruthy();
  expect(swapButton().disabled).toBe(true);
  expect(ticket()).toBeNull();
  expect(lastOverlay).toEqual({
    highlighted: [idOf("Farmgate")],
    position: null,
    trip: null,
    walk: null,
  });
  expect(window.location.search).toBe("?from=farmgate");
});

test("planning#279 the screen never writes its ids over another route's URL", () => {
  // The browser's Back landed on Station detail before this screen's first effect ran (planning#279): the effect
  // must leave that entry alone, or Back would end up on Route and fare again.
  window.history.replaceState(null, "", "/station?station=farmgate");
  show({ from: idOf("Farmgate") });
  expect(window.location.pathname + window.location.search).toBe("/station?station=farmgate");
});

test("planning#190 AC4 From opens the picker at full, Enter chooses, focus returns, the toast names the origin", async () => {
  show();
  fireEvent.click(end("From: Choose station"));
  expect(snap()).toBe("full");
  expect(document.activeElement).toBe(combo());
  expect(combo().getAttribute("aria-expanded")).toBe("true");
  fireEvent.change(combo(), { target: { value: "far" } });
  expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
    "11FarmgateStop 11 of 16",
  ]);
  await act(async () => {
    fireEvent.keyDown(combo(), { key: "Enter" });
  });
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(document.activeElement).toBe(end("From: Farmgate"));
  // The sheet goes back to half, as the handoff's route-toast draws it, so the toast above it stays on screen.
  expect(snap()).toBe("half");
  await waitFor(() => expect(toastText()).toContain("Origin set to Farmgate"));
  expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
  // Announced once, through the shell's polite region.
  expect(
    screen.getAllByText("Origin set to Farmgate").filter((node) => node.closest(".toast") === null),
  ).toHaveLength(1);
});

test("planning#190 AC4 Escape closes the picker without a choice and returns focus to its button", () => {
  show();
  fireEvent.click(end("To: Choose station"));
  fireEvent.keyDown(combo(), { key: "Escape" });
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(document.activeElement).toBe(end("To: Choose station"));
  // No choice, no snap change: Escape leaves the sheet where the picker put it.
  expect(snap()).toBe("full");
  expect(toastText()).toBe("");
});

test("planning#190 leaving the picker field keeps it open; only a choice or Escape closes it", () => {
  show();
  fireEvent.click(end("To: Choose station"));
  act(() => {
    combo().blur();
  });
  expect(screen.getByRole("combobox", { name: "Choose the To station" })).toBeTruthy();
  fireEvent.keyDown(combo(), { key: "Escape" });
  expect(screen.queryByRole("combobox")).toBeNull();
});

test("planning#190 AC4 a click on an option chooses it; the To toast names the destination", async () => {
  show({ from: idOf("Pallabi") });
  fireEvent.click(end("To: Choose station"));
  await act(async () => {
    fireEvent.click(screen.getByRole("option", { name: /Motijheel/u }));
  });
  expect(end("To: Motijheel")).toBeTruthy();
  await waitFor(() => expect(toastText()).toContain("Destination set to Motijheel"));
  expect(window.location.pathname + window.location.search).toBe("/fare/pallabi/motijheel");
});

test("planning#190 AC5 Undo restores the previous end and shows Change undone for 2.5 s", async () => {
  show({ from: idOf("Pallabi"), to: idOf("Motijheel") });
  await pick("From: Pallabi", "farm");
  expect(end("From: Farmgate")).toBeTruthy();
  const undo = await screen.findByRole("button", { name: "Undo" });
  vi.useFakeTimers();
  act(() => {
    fireEvent.click(undo);
  });
  expect(end("From: Pallabi")).toBeTruthy();
  expect(toastText()).toContain("Change undone");
  act(() => {
    vi.advanceTimersByTime(2499);
  });
  expect(document.querySelector(".toast")?.hasAttribute("data-leaving")).toBe(false);
  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(document.querySelector(".toast")?.hasAttribute("data-leaving")).toBe(true);
});

test("planning#190 AC5 Undo of a first choice clears that end again", async () => {
  show();
  await pick("To: Choose station", "agar");
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  expect(end("To: Choose station")).toBeTruthy();
  expect(window.location.search).toBe("");
});

test("planning#190 AC6 From equal to To shows the warning with Choose destination, which opens the To picker", () => {
  show({ from: idOf("Farmgate"), to: idOf("Farmgate") });
  const alert = screen.getByRole("alert");
  expect(alert.textContent).toContain(fareCopy.same);
  expect(alert.getAttribute("data-tone")).toBe("warn");
  expect(ticket()).toBeNull();
  expect(document.querySelector(".along")).toBeNull();
  // The map marks the one station once.
  expect(lastOverlay.highlighted).toEqual([idOf("Farmgate")]);
  fireEvent.click(screen.getByRole("button", { name: fareCopy.chooseDestination }));
  expect(snap()).toBe("full");
  expect(screen.getByRole("combobox", { name: "Choose the To station" })).toBe(
    document.activeElement,
  );
  fireEvent.keyDown(combo(), { key: "Escape" });
  expect(document.activeElement).toBe(end("To: Farmgate"));
});

/** The bundled data with one fare missing (`-1` is a malformed cell) and one cell set to zero. */
function withGaps(): StationDataset {
  const { order, amounts } = baselineDataset.fares;
  const changed = new Map([
    [`${idOf("Uttara South")}>${idOf("Bijoy Sarani")}`, -1],
    [`${idOf("Pallabi")}>${idOf("Kazipara")}`, 0],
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

test("planning#190 AC7 a gap in the fare table shows the info notice, no ticket, and the stations still", () => {
  show({ from: idOf("Uttara South"), to: idOf("Bijoy Sarani") }, withGaps());
  const notice = document.querySelector<HTMLElement>('.notice[data-tone="info"]');
  // An `output` is a polite status.
  expect(notice?.tagName).toBe("OUTPUT");
  expect(notice?.textContent).toBe(fareCopy.noFare);
  expect(ticket()).toBeNull();
  expect(screen.getByRole("heading", { name: fareCopy.along })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Show 4 more" })).toBeTruthy();
});

test("planning#190 AC7 a fare of zero between two stations is never shown as a fare", () => {
  show({ from: idOf("Pallabi"), to: idOf("Kazipara") }, withGaps());
  expect(ticket()).toBeNull();
  expect(document.querySelector('.notice[data-tone="info"]')?.textContent).toBe(fareCopy.noFare);
});

test("planning#190 AC7 with the real table every pair of different stations has a fare", () => {
  // Every pair through `fareCell`, the one rule the screen shows a ticket by; a render costs a 256-cell fare map,
  // so only a sample of pairs is rendered, each end of the line with the other and a middle stop.
  const { fares } = baselineDataset;
  const pairs = stations.flatMap((from) =>
    stations.filter((to) => to.id !== from.id).map((to) => [from, to] as const),
  );
  expect(pairs).toHaveLength(stations.length * (stations.length - 1));
  for (const [from, to] of pairs)
    expect(fareCell(fares, from.id, to.id).kind, `${from.name} to ${to.name}`).toBe("fare");
  const ends = new Set(
    [stations[0], stations[Math.floor(stations.length / 2)], stations.at(-1)].filter(
      (station) => station !== undefined,
    ),
  );
  const sample = pairs.filter(([from, to]) => ends.has(from) && ends.has(to));
  expect(sample).toHaveLength(6);
  for (const [from, to] of sample) {
    show({ from: from.id, to: to.id });
    expect(ticket(), `${from.name} to ${to.name}`).not.toBeNull();
    cleanup();
  }
});

test("planning#190 AC8 swap exchanges the ends, flips the icon once each press and updates the ticket", () => {
  show({ from: idOf("Mirpur 11"), to: idOf("Shahbag") });
  expect(swapButton().disabled).toBe(false);
  expect(swapButton().hasAttribute("data-flipped")).toBe(false);
  fireEvent.click(swapButton());
  expect(end("From: Shahbag")).toBeTruthy();
  expect(end("To: Mirpur 11")).toBeTruthy();
  expect(swapButton().hasAttribute("data-flipped")).toBe(true);
  expect(ticket()?.querySelector(".ticket__toward")?.textContent).toBe("Towards Uttara North");
  expect(window.location.pathname + window.location.search).toBe("/fare/shahbagh/mirpur-11");
  expect(lastOverlay.trip).toEqual({ from: idOf("Shahbag"), to: idOf("Mirpur 11") });
  fireEvent.click(swapButton());
  expect(swapButton().hasAttribute("data-flipped")).toBe(false);
});

test("planning#190 a new id in the params sets that end and keeps the other", () => {
  const { rerender } = show({ from: idOf("Pallabi"), to: idOf("Farmgate") });
  rerender(<Harness params={{ from: idOf("Motijheel") }} />);
  expect(end("From: Motijheel")).toBeTruthy();
  expect(end("To: Farmgate")).toBeTruthy();
  expect(window.location.pathname + window.location.search).toBe("/fare/motijheel/farmgate");
});

test("planning#190 a station the dataset lacks reads as not chosen", () => {
  const short: StationDataset = {
    ...baselineDataset,
    stations: stations.filter((station) => station.name !== "Pallabi"),
  };
  show({ from: idOf("Pallabi") }, short);
  expect(end("From: Choose station")).toBeTruthy();
  expect(window.location.search).toBe("");
});

test("planning#303 R6 an unknown end keeps the valid one and shows a notice naming the unknown end", () => {
  show({ from: "unknown", to: idOf("Farmgate") });
  expect(end("From: Choose station")).toBeTruthy();
  expect(end("To: Farmgate")).toBeTruthy();
  const notice = screen.getByText(fareCopy.unknownEnd(fareCopy.from)).closest(".notice");
  expect(notice?.tagName).toBe("OUTPUT");
  expect(screen.queryByText(fareCopy.unknownEnd(fareCopy.to))).toBeNull();
  expect(window.location.search).toBe("?to=farmgate");
});

test("planning#303 R6 both ends unknown: one notice each; choosing an end removes its notice", async () => {
  show({ from: "unknown", to: "unknown" });
  expect(screen.getByText(fareCopy.unknownEnd(fareCopy.from))).toBeTruthy();
  expect(screen.getByText(fareCopy.unknownEnd(fareCopy.to))).toBeTruthy();
  expect(window.location.search).toBe("");
  await pick("From: Choose station", "Pallabi");
  expect(screen.queryByText(fareCopy.unknownEnd(fareCopy.from))).toBeNull();
  expect(screen.getByText(fareCopy.unknownEnd(fareCopy.to))).toBeTruthy();
});

test("planning#304 a pick settles the unknown end: its Undo clears the end but brings no notice back", async () => {
  show({ from: "unknown", to: idOf("Farmgate") });
  await pick("From: Choose station", "Pallabi");
  expect(screen.queryByText(fareCopy.unknownEnd(fareCopy.from))).toBeNull();
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  expect(end("From: Choose station")).toBeTruthy();
  expect(screen.queryByText(fareCopy.unknownEnd(fareCopy.from))).toBeNull();
});

test("planning#304 an id the dataset lacks shows the unknown-end notice, as an unknown slug does", () => {
  const short: StationDataset = {
    ...baselineDataset,
    stations: stations.filter((station) => station.name !== "Pallabi"),
  };
  show({ from: idOf("Pallabi"), to: idOf("Farmgate") }, short);
  expect(end("From: Choose station")).toBeTruthy();
  expect(screen.getByText(fareCopy.unknownEnd(fareCopy.from))).toBeTruthy();
  expect(screen.queryByText(fareCopy.unknownEnd(fareCopy.to))).toBeNull();
});

test("planning#303 R6 a later link with an unknown end clears that end and says so", () => {
  const { rerender } = show({ from: idOf("Pallabi"), to: idOf("Farmgate") });
  expect(document.querySelector(".notice")).toBeNull();
  rerender(<Harness params={{ to: "unknown" }} />);
  expect(end("From: Pallabi")).toBeTruthy();
  expect(end("To: Choose station")).toBeTruthy();
  expect(screen.getByText(fareCopy.unknownEnd(fareCopy.to))).toBeTruthy();
});
