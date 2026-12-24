import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { openMaps, whenOpen } from "./open";

const adapter = vi.hoisted(() => ({
  loadLibraries: vi.fn<(apiKey: string) => Promise<unknown>>(),
  resetLibraries: vi.fn<() => void>(),
}));
vi.mock("./index", () => adapter);

const yes = (): boolean => true;

const page = (name: "readyState" | "onLine", value: unknown): void => {
  Object.defineProperty(name === "onLine" ? navigator : document, name, {
    configurable: true,
    value,
  });
};

beforeEach(() => {
  adapter.loadLibraries.mockReset().mockResolvedValue({});
  adapter.resetLibraries.mockReset();
});
afterEach(() => {
  Reflect.deleteProperty(document, "readyState");
  Reflect.deleteProperty(navigator, "onLine");
  Reflect.deleteProperty(navigator, "connection");
});

test("the libraries are asked for once the window has loaded, not before", async () => {
  page("readyState", "interactive");
  openMaps(yes, "fake-key-for-tests");
  await import("./index");
  expect(adapter.loadLibraries).not.toHaveBeenCalled();
  window.dispatchEvent(new Event("load"));
  await vi.waitFor(() =>
    expect(adapter.loadLibraries).toHaveBeenCalledExactlyOnceWith("fake-key-for-tests"),
  );
});

test("without a key or on Data Saver nothing is asked for", async () => {
  openMaps(yes, null);
  Object.defineProperty(navigator, "connection", {
    configurable: true,
    value: { saveData: true },
  });
  openMaps(yes, "fake-key-for-tests");
  await import("./index");
  await Promise.resolve();
  expect(adapter.loadLibraries).not.toHaveBeenCalled();
});

test("the page is checked when the moment comes, not when it is opened", async () => {
  page("onLine", false);
  const wanted = vi.fn<() => boolean>(() => false);
  openMaps(wanted, "fake-key-for-tests");
  expect(wanted).not.toHaveBeenCalled();
  window.dispatchEvent(new Event("online"));
  expect(wanted).toHaveBeenCalledTimes(1);
  await import("./index");
  await Promise.resolve();
  expect(adapter.loadLibraries).not.toHaveBeenCalled();
});

test.each([
  ["online is kept for the provider", true, 0],
  ["while offline is forgotten, so the provider asks again", false, 1],
] as const)("a load that fails %s", async (_name, onLine, resets) => {
  const failure: { reject?: (cause: Error) => void } = {};
  const load = new Promise<never>((_resolve, reject) => {
    failure.reject = reject;
  });
  adapter.loadLibraries.mockReturnValue(load);
  openMaps(yes, "fake-key-for-tests");
  await vi.waitFor(() => expect(adapter.loadLibraries).toHaveBeenCalledTimes(1));
  page("onLine", onLine);
  failure.reject?.(new Error("script blocked key=abc"));
  await expect(load).rejects.toThrow("script blocked");
  await Promise.resolve();
  expect(adapter.resetLibraries).toHaveBeenCalledTimes(resets);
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
