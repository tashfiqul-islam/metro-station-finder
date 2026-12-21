import { expect, test } from "vitest";

test("planning#324 the entry starts the page on the real document and window", async () => {
  document.body.innerHTML =
    '<svg id="scene" viewBox="0 0 1600 1000"></svg><button id="back" type="button">Go back</button>';
  await import("./not-found");
  expect(document.getElementById("scene")?.hasAttribute("data-fit")).toBe(true);
});
