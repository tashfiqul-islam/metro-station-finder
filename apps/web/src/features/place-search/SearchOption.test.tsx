import { baselineDataset } from "@metro/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import type { Row } from "./model";
import { buildRows } from "./model";
import { SearchOption } from "./SearchOption";

const stations = baselineDataset.stations;

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(cleanup);
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

function only(rows: readonly Row[]): Row {
  const [row] = rows;
  if (row === undefined) throw new Error("row missing");
  return row;
}

test("planning#334 a station option shows its stop, the matched part in bold, and reports a pointer choice", () => {
  const station = stations[1];
  if (station === undefined) throw new Error("station missing");
  const row = only(buildRows([{ station, range: [0, 2] }], []));
  const onChoose = vi.fn<(row: Row, source: "keyboard" | "pointer") => void>();
  render(<SearchOption row={row} id="opt" active stations={stations} onChoose={onChoose} />);
  const option = screen.getByRole("option");
  expect(option.id).toBe("opt");
  expect(option.getAttribute("aria-selected")).toBe("true");
  expect(option.querySelector(".option__match")?.textContent).toBe(station.name.slice(0, 2));
  expect(option.querySelector(".roundel")?.getAttribute("data-stop")).toBe("2");
  fireEvent.click(option, { detail: 1 });
  expect(onChoose).toHaveBeenCalledWith(row, "pointer");
});

test("planning#334 a place option shows its detail only when there is one; a virtual click counts as keyboard", () => {
  const withDetail = only(
    buildRows([], [{ id: "g1", name: "Sample Place A", detail: "Dhaka", range: null }]),
  );
  const onChoose = vi.fn<(row: Row, source: "keyboard" | "pointer") => void>();
  const { rerender } = render(
    <SearchOption row={withDetail} id="p" active={false} stations={stations} onChoose={onChoose} />,
  );
  const option = screen.getByRole("option");
  expect(option.getAttribute("aria-selected")).toBe("false");
  expect(option.querySelector(".option__match")).toBeNull();
  expect(option.querySelector(".option__sub")?.textContent).toBe("Dhaka");
  fireEvent.click(option, { detail: 0 });
  expect(onChoose).toHaveBeenCalledWith(withDetail, "keyboard");
  const bare = only(buildRows([], [{ id: "g2", name: "Sample Place B", detail: "", range: null }]));
  rerender(
    <SearchOption row={bare} id="p" active={false} stations={stations} onChoose={onChoose} />,
  );
  expect(screen.getByRole("option").querySelector(".option__sub")).toBeNull();
});
