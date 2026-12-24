import type { Coordinate } from "@metro/core";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import type { PlaceSearchService, PlaceSuggestion } from "../../adapters/maps/context";
import { usePlaceChoice } from "./use-place-choice";
import type { ChoiceSource } from "./use-place-choice";

const PLACE: PlaceSuggestion = { id: "g1", name: "Sample Place A", detail: "", range: null };
const SPOT: Coordinate = { lat: 23.8, lng: 90.4 };

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(cleanup);
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

function service(choose: PlaceSearchService["choose"]): PlaceSearchService {
  return {
    suggest: vi.fn<PlaceSearchService["suggest"]>(),
    choose: vi.fn<PlaceSearchService["choose"]>(choose),
    abandon: vi.fn<PlaceSearchService["abandon"]>(),
  };
}

function setup(from: PlaceSearchService | null) {
  const onPlace =
    vi.fn<(location: Coordinate, place: PlaceSuggestion, source: ChoiceSource) => void>();
  const onPlaceFailure = vi.fn<() => void>();
  const { result } = renderHook(() => usePlaceChoice({ service: from, onPlace, onPlaceFailure }));
  return { choice: () => result.current, onPlace, onPlaceFailure };
}

test("planning#334 a chosen place reports the location the adapter fetched", async () => {
  const from = service(() => Promise.resolve(SPOT));
  const { choice, onPlace, onPlaceFailure } = setup(from);
  await act(async () => {
    choice().choose(PLACE, "pointer");
  });
  expect(from.choose).toHaveBeenCalledWith(PLACE);
  expect(onPlace).toHaveBeenCalledWith(SPOT, PLACE, "pointer");
  expect(onPlaceFailure).not.toHaveBeenCalled();
});

test("planning#334 a failed fetch reports a failure with no cause", async () => {
  const { choice, onPlace, onPlaceFailure } = setup(
    service(() => Promise.reject(new Error("typed text"))),
  );
  await act(async () => {
    choice().choose(PLACE, "pointer");
  });
  expect(onPlace).not.toHaveBeenCalled();
  expect(onPlaceFailure).toHaveBeenCalledWith();
});

test("planning#334 with no Places service a choice fails at once", () => {
  const { choice, onPlaceFailure } = setup(null);
  choice().choose(PLACE, "pointer");
  expect(onPlaceFailure).toHaveBeenCalledTimes(1);
});

test("planning#334 a cancel drops an answer or a failure still on its way", async () => {
  const pending: { settle?: (value: Coordinate) => void; refuse?: (reason: unknown) => void } = {};
  const { choice, onPlace, onPlaceFailure } = setup(
    service(
      vi
        .fn<PlaceSearchService["choose"]>()
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              pending.settle = resolve;
            }),
        )
        .mockImplementationOnce(
          () =>
            new Promise((_resolve, reject) => {
              pending.refuse = reject;
            }),
        ),
    ),
  );
  choice().choose(PLACE, "pointer");
  choice().cancel();
  choice().choose(PLACE, "pointer");
  choice().cancel();
  await act(async () => {
    pending.settle?.(SPOT);
    pending.refuse?.(new Error("late"));
  });
  expect(onPlace).not.toHaveBeenCalled();
  expect(onPlaceFailure).not.toHaveBeenCalled();
});
