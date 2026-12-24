import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { setupAppRoutes } from "../test-support/app-routes";
import { AppRoutes, loadRouteTable } from "./AppRoutes";

// The first screen's chunk is in before the app renders, as the built HTML's preload makes it. A file of its own:
// `AppRoutes` keeps that import in module state, so another test in this file would warm it first.
setupAppRoutes([
  async () => loadRouteTable(),
  () => import("./features/nearby/Nearby"),
  () => import("./shell/map/MapLayer"),
  () => import("./shell/SectionNav"),
]);

test("a first screen whose chunk is in is drawn without its lazy boundary's pending status", async () => {
  // Every pending status that reaches the page. A lazy boundary always suspends on its first render, so a boundary
  // round the screen would put one here.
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
