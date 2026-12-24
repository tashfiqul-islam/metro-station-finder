import { stationId } from "@metro/core";
import type { StationDataset, StationId } from "@metro/core";
import { cleanup, render } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, vi } from "vitest";

import FareScreen from "../src/features/fare/FareScreen";
import { setRoutePaths } from "../src/navigation";
import { AppShell } from "../src/shell/AppShell";
import { MapOverlayContext } from "../src/shell/map/overlay-context";
import { COLD_GRAPH_MS } from "./lazy";
import { stubMatchMedia } from "./match-media";
import { settleShell } from "./shell";
import { syntheticStation } from "./synthetic-line";

/** Registers the hooks of a Route and fare test file: the shell is warm, and each test starts at `/fare`. */
export function setUpFareScreen(): void {
  beforeAll(async () => {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
    // The toast view is a lazy shell part: loaded here so a test waits only for what it checks.
    await import("../src/shell/toast-view");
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
    vi.restoreAllMocks();
    setRoutePaths([]);
  });
  afterAll(() => {
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  });
}

/** The id of stop `n` (1-based) of a synthetic line. */
export const stop = (n: number): StationId => stationId(`stop-${n}`);

/** A line of `count` made-up stops: 10 per stop plus 10, and no fare (`-1`) for the `gap` trip. */
export function syntheticDataset(
  count: number,
  gap?: { readonly from: number; readonly to: number },
): StationDataset {
  const stations = Array.from({ length: count }, (_, index) =>
    syntheticStation(`stop-${index + 1}`, `Station ${index + 1}`),
  );
  return {
    version: "synthetic",
    source: "test",
    stations,
    fares: {
      order: stations.map(({ id }) => id),
      amounts: stations.map((_, row) =>
        stations.map((__, column) => {
          if (row + 1 === gap?.from && column + 1 === gap.to) return -1;
          return row === column ? 0 : 10 + 10 * Math.abs(row - column);
        }),
      ),
    },
  };
}

/** The screen in the shell, with a map overlay nobody reads. */
export function renderFareScreen(
  dataset: StationDataset,
  params: { readonly from?: StationId; readonly to?: StationId } = {},
): void {
  render(
    <AppShell>
      <MapOverlayContext value={vi.fn<() => void>()}>
        <FareScreen params={params} dataset={dataset} />
      </MapOverlayContext>
    </AppShell>,
  );
}
