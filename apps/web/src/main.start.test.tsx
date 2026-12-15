import { afterAll, beforeAll, expect, test, vi } from "vitest";

import { COLD_GRAPH_MS } from "../test-support/lazy";

// What main.tsx does first, in order: the route table and first screen start, then the first render.
const order = vi.hoisted((): string[] => []);
vi.mock("./AppRoutes", () => ({
  AppRoutes: () => null,
  startRouteTable: () => {
    order.push("start");
  },
}));
vi.mock("react-dom/client", () => ({
  createRoot: () => ({
    render: () => {
      order.push("render");
    },
  }),
}));

// main.tsx runs on import, so importing it is the act under test. Its first import loads and transforms its whole
// module graph, a cold-graph wait (METRO-125) that outran the test's own timeout on a loaded machine (planning#253):
// it runs here, with the hook timeout sized for it, and the test checks what that evaluation did.
beforeAll(async () => {
  const root = document.createElement("div");
  root.id = "root";
  document.body.append(root);
  await import("./main");
}, COLD_GRAPH_MS);
afterAll(() => {
  document.getElementById("root")?.remove();
});

test("planning#207 main.tsx starts the route table at module evaluation, before the first render", () => {
  expect(order).toEqual(["start", "render"]);
});
