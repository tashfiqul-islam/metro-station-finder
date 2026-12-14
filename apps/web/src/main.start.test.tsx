import { afterEach, expect, test, vi } from "vitest";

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

afterEach(() => {
  document.getElementById("root")?.remove();
});

test("planning#207 main.tsx starts the route table at module evaluation, before the first render", async () => {
  const root = document.createElement("div");
  root.id = "root";
  document.body.append(root);
  await import("./main");
  expect(order).toEqual(["start", "render"]);
});
