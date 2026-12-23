import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { setupAppRoutes } from "../test-support/app-routes";
import { AppRoutes, loadRouteTable } from "./AppRoutes";

// The first screen's chunk is in before the app renders, as the built HTML's preload makes it (planning#244). A file of
// its own: `AppRoutes` keeps the first screen's import in module state, one per test file, so another test that renders
// the app's own table first would warm it and this test would no longer check the chain.
setupAppRoutes([
  async () => loadRouteTable(),
  () => import("./features/nearby/Nearby"),
  () => import("./shell/map/MapLayer"),
  () => import("./shell/SectionNav"),
]);

test("planning#244 a first screen whose chunk is in is drawn without its lazy boundary's pending status", async () => {
  // Every pending status that reaches the page. A lazy boundary always suspends on its first render, so the screen's
  // own boundary would put one here, and React would then hold the screen back up to 300 ms after it.
  const statuses: string[] = [];
  const observer = new MutationObserver(() => {
    for (const status of document.querySelectorAll("output.lazy"))
      statuses.push(status.textContent ?? "");
  });
  observer.observe(document.body, { childList: true, subtree: true });
  try {
    render(<AppRoutes />);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Nearest Metro station" }),
    ).toBeTruthy();
  } finally {
    observer.disconnect();
  }
  expect(statuses).toEqual([]);
  expect(document.querySelectorAll(".lazy")).toHaveLength(0);
});
