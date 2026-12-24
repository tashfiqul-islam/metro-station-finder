import { afterAll, beforeAll, expect, test, vi } from "vitest";

import { COLD_GRAPH_MS } from "../test-support/lazy";

// What main.tsx does first, in order: the route table and first screen start, then the first render.
const order = vi.hoisted((): string[] => []);
// The route table's load, settled by the test.
const table = vi.hoisted(() => {
  const held: { resolve?: (screen: unknown) => void } = {};
  const promise = new Promise<unknown>((resolve) => {
    held.resolve = resolve;
  });
  return { promise, held };
});
vi.mock("./AppRoutes", () => ({
  AppRoutes: () => null,
  loadRouteTable: () => Promise.resolve(null),
  startRouteTable: () => {
    order.push("start");
    return table.promise;
  },
}));
vi.mock("react-dom/client", () => ({
  createRoot: () => ({
    render: () => {
      order.push("render");
    },
  }),
}));

// main.tsx runs on import, so importing it is the act under test. It loads its whole module graph, so it runs here,
// with the hook timeout sized for a cold graph, and the test checks what that evaluation did.
beforeAll(async () => {
  const root = document.createElement("div");
  root.id = "root";
  document.body.append(root);
  await import("./main");
}, COLD_GRAPH_MS);
afterAll(() => {
  document.getElementById("root")?.remove();
});

test("main.tsx starts the route table at module evaluation, and an empty root renders only once it is in", async () => {
  // The dev server's empty root: no render yet, so no effect of the sheet or the theme button runs before the route
  // table has filled their actions.
  expect(order).toEqual(["start"]);
  table.held.resolve?.(null);
  await table.promise;
  expect(order).toEqual(["start", "render"]);
});
