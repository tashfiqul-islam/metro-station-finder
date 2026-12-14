import { afterEach, expect, test, vi } from "vitest";

import { startRouteTable } from "./AppRoutes";

// The app's table, reduced to two routes whose screen loaders record that they were asked; the Route and fare
// loader rejects, as a chunk that cannot be fetched does.
const loads = vi.hoisted(() => ({
  nearby: vi.fn<() => Promise<{ default: () => null }>>(async () => ({ default: () => null })),
  fare: vi.fn<() => Promise<never>>(async () => Promise.reject(new Error("chunk 404"))),
}));
vi.mock("./routes", () => ({
  routes: [
    { path: "/", load: loads.nearby },
    { path: "/fare", load: loads.fare },
  ],
}));

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

test("planning#207 startRouteTable starts the current path's screen import as soon as the table is in, and drops its rejection", async () => {
  window.history.replaceState(null, "", "/fare");
  startRouteTable();
  // Nothing rendered: the import starts from the table promise alone. A rejection left unhandled would fail the run.
  await vi.waitFor(() => {
    expect(loads.fare).toHaveBeenCalledTimes(1);
  });
  expect(loads.nearby).not.toHaveBeenCalled();
});
