import { baselineDataset } from "@metro/core";
import type { Station } from "@metro/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import type { ReactElement } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { MapsContext } from "../../adapters/maps/context";
import type { MapsState } from "../../adapters/maps/context";
import { readRecents, setRecents } from "./recents";
import { useSearchField } from "./use-search-field";

const stations = baselineDataset.stations;
const state: MapsState = { status: "unavailable", routes: null, places: null, load: () => {} };
const onStation = vi.fn<(station: Station, source: "keyboard" | "pointer") => void>();
const onEngage = vi.fn<() => void>();

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
beforeEach(() => {
  setRecents([]);
  onStation.mockReset();
  onEngage.mockReset();
});
afterEach(cleanup);
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

function firstStation(): Station {
  const [station] = stations;
  if (station === undefined) throw new Error("station missing");
  return station;
}

/** The hook wired to a bare input: no listbox markup, only what the hook reports. */
function Harness(): ReactElement {
  const input = useRef<HTMLInputElement>(null);
  const field = useSearchField({
    stations,
    input,
    onStation,
    onPlace: vi.fn<() => void>(),
    onPlaceFailure: vi.fn<() => void>(),
    onEngage,
  });
  return (
    <>
      <input
        ref={input}
        aria-label="field"
        value={field.text}
        onChange={field.onChange}
        onKeyDown={field.onKeyDown}
      />
      <button type="button" onClick={field.browseAll}>
        browse
      </button>
      <output data-expanded={String(field.expanded)} data-rows={field.shown.rows.length}>
        {field.status}
      </output>
    </>
  );
}

const box = (): HTMLInputElement => screen.getByRole<HTMLInputElement>("textbox");
const report = (): HTMLElement => screen.getByRole("status");

test("planning#334 typed text lists the matching station first and Enter chooses it", () => {
  const first = firstStation();
  render(
    <MapsContext value={state}>
      <Harness />
    </MapsContext>,
  );
  fireEvent.change(box(), { target: { value: first.name } });
  expect(onEngage).toHaveBeenCalledWith();
  expect(report().dataset["expanded"]).toBe("true");
  fireEvent.keyDown(box(), { key: "Enter" });
  expect(onStation).toHaveBeenCalledWith(first, "keyboard");
  expect(readRecents()).toEqual([first.id]);
  expect(box().value).toBe(first.name);
  expect(report().dataset["expanded"]).toBe("false");
});

test("planning#334 Browse all lists every station and Escape closes, then clears", () => {
  const first = firstStation();
  render(
    <MapsContext value={state}>
      <Harness />
    </MapsContext>,
  );
  fireEvent.click(screen.getByRole("button", { name: "browse" }));
  expect(document.activeElement).toBe(box());
  expect(report().dataset["rows"]).toBe(String(stations.length));
  expect(report().textContent).toBe(`All ${stations.length} stations`);
  fireEvent.change(box(), { target: { value: first.name } });
  fireEvent.keyDown(box(), { key: "Escape" });
  expect(report().dataset["expanded"]).toBe("false");
  expect(box().value).toBe(first.name);
  fireEvent.keyDown(box(), { key: "Escape" });
  expect(box().value).toBe("");
});
