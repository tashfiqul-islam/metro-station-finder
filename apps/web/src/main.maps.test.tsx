import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { COLD_GRAPH_MS } from "../test-support/lazy";

const openMaps = vi.hoisted(() => vi.fn<() => void>());
/** The route table main.tsx gets; null when its chunk could not be fetched. */
const held = vi.hoisted((): { table: { routes: readonly object[] } | null } => ({ table: null }));
vi.mock("./adapters/maps/open", () => ({ openMaps }));
vi.mock("./AppRoutes", () => ({
  AppRoutes: () => null,
  loadRouteTable: () => Promise.resolve(held.table),
  startRouteTable: () => Promise.resolve(null),
}));
vi.mock("react-dom/client", () => ({ createRoot: () => ({ render: () => {} }) }));

beforeEach(() => {
  vi.resetModules();
  openMaps.mockReset();
  const root = document.createElement("div");
  root.id = "root";
  document.body.append(root);
});
afterEach(() => {
  document.getElementById("root")?.remove();
});

test.each([
  ["asks for Google's map on a page that loads it", { path: "/", mapLoadsGoogle: true }, 1],
  ["asks for nothing on any other page", { path: "/" }, 0],
  ["asks for nothing without a route table", null, 0],
] as const)(
  "main.tsx %s",
  async (_name, route, calls) => {
    held.table = route && { routes: [route] };
    await import("./main");
    await Promise.resolve();
    expect(openMaps).toHaveBeenCalledTimes(calls);
  },
  COLD_GRAPH_MS,
);
