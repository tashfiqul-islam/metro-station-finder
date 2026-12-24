import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { setupAppRoutes } from "../test-support/app-routes";
import { AppRoutes } from "./AppRoutes";

// Loads the lazy chunks first, with a hook timeout sized for a cold module graph. The pending status below is still
// seen: a loaded module does not make a lazy boundary resolve at once.
setupAppRoutes([
  () => import("./features/nearby/Nearby"),
  () => import("./shell/map/MapLayer"),
  () => import("./shell/SectionNav"),
]);

test("the app renders the nearest-station slice with the real adapter and no key", async () => {
  render(<AppRoutes />);
  // A pending box first, then the slice inside the shell. The route table's box and the map are silent; the screen's
  // box is the one status.
  expect(screen.getByText("Loading").closest(".lazy")).not.toBeNull();
  expect(
    await screen.findByRole("heading", { level: 1, name: "Nearest Metro station" }),
  ).toBeTruthy();
  // No build-time key in tests: the visible "maps unavailable" state, and nothing loads from Google.
  expect(
    screen.getByText(/Place search is unavailable right now/u).closest("output"),
  ).not.toBeNull();
  expect(screen.queryByText("Search for a place")).toBeNull();
  // One main landmark (the shell's panel) holds the slice.
  expect(screen.getAllByRole("main")).toHaveLength(1);
  expect(screen.getByRole("main").contains(screen.getByRole("heading", { level: 1 }))).toBe(true);
});
