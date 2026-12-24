import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";

import { useMapView } from "./use-map-view";
import { FIT } from "./view";

afterEach(cleanup);

test("a view whose svg was never attached wires no wheel listener and starts at the fit view", () => {
  const { result, unmount } = renderHook(() => useMapView());
  expect(result.current.svg.current).toBeNull();
  expect(result.current.view).toEqual(FIT);
  // The effect had nothing to clean up: unmounting is quiet.
  expect(() => {
    unmount();
  }).not.toThrow();
});
