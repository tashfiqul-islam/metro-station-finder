import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { COLD_GRAPH_MS } from "../test-support/lazy";

const openMaps = vi.hoisted(() => vi.fn<(wanted: () => boolean) => void>());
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
  ["on a page that loads it", { path: "/", mapLoadsGoogle: true }, [true]],
  ["on no other page", { path: "/" }, [false]],
  ["not without a route table", null, []],
] as const)(
  "main.tsx wants Google's map %s",
  async (_name, route, wanted) => {
    held.table = route && { routes: [route] };
    await import("./main");
    await Promise.resolve();
    expect(openMaps.mock.calls.map(([want]) => want())).toEqual(wanted);
  },
  COLD_GRAPH_MS,
);
