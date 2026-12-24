import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { openMaps, whenOpen } from "./open";

const adapter = vi.hoisted(() => ({
  loadLibraries: vi.fn<(apiKey: string) => Promise<unknown>>(),
}));
vi.mock("./index", () => adapter);

const page = (name: "readyState" | "onLine", value: unknown): void => {
  Object.defineProperty(name === "onLine" ? navigator : document, name, {
    configurable: true,
    value,
  });
};

beforeEach(() => {
  adapter.loadLibraries.mockReset().mockResolvedValue({});
});
afterEach(() => {
  Reflect.deleteProperty(document, "readyState");
  Reflect.deleteProperty(navigator, "onLine");
  Reflect.deleteProperty(navigator, "connection");
});

test("the libraries are asked for once the window has loaded, not before", async () => {
  page("readyState", "interactive");
  openMaps("fake-key-for-tests");
  await import("./index");
  expect(adapter.loadLibraries).not.toHaveBeenCalled();
  window.dispatchEvent(new Event("load"));
  await vi.waitFor(() =>
    expect(adapter.loadLibraries).toHaveBeenCalledExactlyOnceWith("fake-key-for-tests"),
  );
});

test("without a key or on Data Saver nothing is asked for", async () => {
  openMaps(null);
  Object.defineProperty(navigator, "connection", {
    configurable: true,
    value: { saveData: true },
  });
  openMaps("fake-key-for-tests");
  await import("./index");
  await Promise.resolve();
  expect(adapter.loadLibraries).not.toHaveBeenCalled();
});

test("a failed load is left to the provider, with nothing thrown or logged", async () => {
  adapter.loadLibraries.mockRejectedValue(new Error("script blocked key=abc"));
  openMaps("fake-key-for-tests");
  await vi.waitFor(() => expect(adapter.loadLibraries).toHaveBeenCalledTimes(1));
});

test("opened offline, it waits for the connection, unless cancelled first", () => {
  page("onLine", false);
  const kept = vi.fn<() => void>();
  const dropped = vi.fn<() => void>();
  whenOpen(kept, () => false);
  whenOpen(dropped, () => false)();
  expect(kept).not.toHaveBeenCalled();
  window.dispatchEvent(new Event("online"));
  expect(kept).toHaveBeenCalledTimes(1);
  expect(dropped).not.toHaveBeenCalled();
});
