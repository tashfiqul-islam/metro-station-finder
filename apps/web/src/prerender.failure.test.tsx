import type * as core from "@metro/core";
import { afterEach, expect, test, vi } from "vitest";

import { COLD_GRAPH_MS } from "../test-support/lazy";

afterEach(() => {
  vi.doUnmock("./routes");
  vi.doUnmock("@metro/core");
  vi.resetModules();
  window.history.replaceState(null, "", "/");
});

const describePair = async (): Promise<string> => {
  window.history.replaceState(null, "", "/fare/uttara-north/motijheel");
  const { prerender } = await import("./prerender");
  return (await prerender()).description;
};

test("a prerender whose route table cannot load throws, so the build never ships a page without its screen", async () => {
  vi.doMock("./routes", () => {
    throw new Error("chunk 404");
  });
  const { prerender } = await import("./prerender");
  await expect(prerender()).rejects.toThrow("could not load the route table or the screen");
});

test(
  "a fare pair's description names the fare",
  async () => {
    expect(await describePair()).toMatch(/to Motijheel is \d+ taka, with/u);
  },
  COLD_GRAPH_MS,
);

test(
  "a fare pair the table has no fare for is described without an amount",
  async () => {
    vi.doMock("@metro/core", async (importOriginal) => ({
      ...(await importOriginal<typeof core>()),
      findFare: () => ({ kind: "unknown" }),
    }));
    expect(await describePair()).toMatch(/to Motijheel, with the stations on the trip\.$/u);
  },
  COLD_GRAPH_MS,
);
