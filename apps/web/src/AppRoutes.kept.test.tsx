import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";

import { COLD_GRAPH_MS, preloadLazy, settleImports } from "../test-support/lazy";
import { AppRoutes } from "./AppRoutes";
import { routes } from "./routes";
import type { RouteTable } from "./routes";

// Loads the lazy chunks the tests render, with a hook timeout sized for a cold graph (METRO-125, planning#206).
// The real Nearby screen beside a second route.
beforeAll(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  await preloadLazy(
    () => import("./features/nearby/Nearby"),
    () => import("./shell/map/MapLayer"),
    () => import("./shell/SectionNav"),
  );
}, COLD_GRAPH_MS);
beforeEach(() => {
  window.history.replaceState(null, "", "/");
});
afterEach(async () => {
  await settleImports();
  cleanup();
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

function Other() {
  return <h1>Other screen</h1>;
}

const [nearby] = routes;
const table: RouteTable = [
  nearby,
  {
    path: "/other",
    title: "Other",
    accepts: (search) => search === "",
    load: () => Promise.resolve({ default: Other }),
  },
];

/** Back and Forward: the browser changes the URL, then fires `popstate`. */
const goTo = async (path: string): Promise<void> => {
  await act(async () => {
    window.history.pushState(null, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
};

test("METRO-169 AC3 text typed in Nearby is kept when the user switches route and returns", async () => {
  render(<AppRoutes routes={table} />);
  await screen.findByRole("heading", { level: 1, name: "Nearest Metro station" });
  const field = screen.getByRole("combobox");
  fireEvent.change(field, { target: { value: "Fictional Lane" } });
  expect(screen.getByRole<HTMLInputElement>("combobox").value).toBe("Fictional Lane");

  await goTo("/other");
  await screen.findByRole("heading", { level: 1, name: "Other screen" });
  expect(screen.queryByRole("heading", { level: 1, name: "Nearest Metro station" })).toBeNull();

  await goTo("/");
  await screen.findByRole("heading", { level: 1, name: "Nearest Metro station" });
  expect(screen.getByRole<HTMLInputElement>("combobox").value).toBe("Fictional Lane");
  // The same input element: the screen was kept, not mounted again.
  expect(screen.getByRole("combobox")).toBe(field);
});

test("planning#259 a navigation to a screen whose chunk is in draws it without React's 300 ms reveal hold", async () => {
  render(<AppRoutes routes={table} />);
  await screen.findByRole("heading", { level: 1, name: "Nearest Metro station" });
  // When the screen's heading reaches the page, timed by the DOM change itself rather than by a findBy poll.
  let drawn = Number.NaN;
  const observer = new MutationObserver(() => {
    if (Number.isNaN(drawn) && screen.queryByRole("heading", { name: "Other screen" }) !== null)
      drawn = performance.now();
  });
  observer.observe(document.body, { childList: true, subtree: true });
  const start = performance.now();
  try {
    // Synchronous act: the navigation renders now, and the chunk settles after it, as in the browser.
    act(() => {
      window.history.pushState(null, "", "/other");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await screen.findByRole("heading", { level: 1, name: "Other screen" });
  } finally {
    observer.disconnect();
  }
  // A lazy boundary that showed its fallback is revealed no sooner than 300 ms after it (React's FALLBACK_THROTTLE_MS,
  // less its 10 ms slack): a screen drawn sooner was never held behind one.
  expect(drawn - start).toBeLessThan(290);
});

test("METRO-177 AC1 the map is mounted once: the same map stays through two route switches", async () => {
  render(<AppRoutes routes={table} />);
  await screen.findByRole("heading", { level: 1, name: "Nearest Metro station" });
  const map = await screen.findByRole("region", { name: "Line map" });

  await goTo("/other");
  await screen.findByRole("heading", { level: 1, name: "Other screen" });
  // The map persists across routes: the same element, not a new mount, and none of Nearby's marks.
  expect(screen.getByRole("region", { name: "Line map" })).toBe(map);

  await goTo("/");
  await screen.findByRole("heading", { level: 1, name: "Nearest Metro station" });
  expect(screen.getByRole("region", { name: "Line map" })).toBe(map);
});
