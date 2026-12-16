import { baselineDataset, stationId, stationIds } from "@metro/core";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { looksLikePosition } from "../../privacy";
import type * as RecentsModule from "./recents";

/** The recents module keeps this page's list in memory, so every test loads a fresh copy of it. */
async function fresh(): Promise<typeof RecentsModule> {
  vi.resetModules();
  return import("./recents");
}

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

const [first, second, third, fourth, fifth, sixth] = stationIds;

test("planning#308 recent stations are kept under the versioned key msf:v1:recents", async () => {
  const { RECENTS_KEY } = await fresh();
  expect(RECENTS_KEY).toBe("msf:v1:recents");
});

test("planning#308 a fresh profile has no recents", async () => {
  const { readRecents } = await fresh();
  expect(readRecents()).toEqual([]);
});

test("planning#308 recents are newest first, de-duplicated and at most five", async () => {
  const { addRecent, readRecents } = await fresh();
  for (const id of [first, second, third, fourth, fifth, sixth, second]) addRecent(must(id));
  expect(readRecents()).toEqual([second, sixth, fifth, fourth, third]);
});

test("planning#308 recents survive a reload on the same device", async () => {
  const before = await fresh();
  before.addRecent(must(first));
  before.addRecent(must(second));
  const after = await fresh();
  expect(after.readRecents()).toEqual([second, first]);
});

test("planning#308 clearing empties the list and the store; setting a list back restores it (Undo)", async () => {
  const { addRecent, readRecents, RECENTS_KEY, setRecents } = await fresh();
  addRecent(must(first));
  addRecent(must(second));
  const saved = readRecents();
  setRecents([]);
  expect(readRecents()).toEqual([]);
  expect(localStorage.getItem(RECENTS_KEY)).toBe("");
  setRecents(saved);
  expect(readRecents()).toEqual([second, first]);
});

test("planning#308 a stray stored value (a coordinate, an unknown id, a duplicate, too many) reads as no recents", async () => {
  const { readRecents, RECENTS_KEY } = await fresh();
  for (const stray of [
    "23.8 90.4",
    "uttara-north 23.8,90.4",
    "not-a-station",
    `${must(first)} ${must(first)}`,
    stationIds.slice(0, 6).join(" "),
    ` ${must(first)}`,
  ]) {
    localStorage.setItem(RECENTS_KEY, stray);
    expect(readRecents(), stray).toEqual([]);
  }
});

test("planning#308 privacy: the stored value is station ids only and never holds a coordinate-like number", async () => {
  const { addRecent, RECENTS_KEY } = await fresh();
  for (const id of stationIds) {
    addRecent(id);
    const value = localStorage.getItem(RECENTS_KEY) ?? "";
    expect(value.split(" ").every((part) => stationIds.includes(stationId(part)))).toBe(true);
    expect(looksLikePosition(value)).toBe(false);
    expect(value).not.toMatch(/\d[.,]\d/u);
    for (const station of baselineDataset.stations) {
      expect(value).not.toContain(String(station.coordinate.lat).slice(0, 5));
      expect(value).not.toContain(String(station.coordinate.lng).slice(0, 5));
    }
  }
});

test("planning#308 blocked storage: recents still apply for this page", async () => {
  vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  const { addRecent, readRecents } = await fresh();
  addRecent(must(first));
  expect(readRecents()).toEqual([first]);
});

test("planning#308 a change tells every subscriber on this page", async () => {
  const { addRecent, subscribeRecents } = await fresh();
  const listener = vi.fn<() => void>();
  const stop = subscribeRecents(listener);
  addRecent(must(first));
  expect(listener).toHaveBeenCalledTimes(1);
  stop();
  addRecent(must(second));
  expect(listener).toHaveBeenCalledTimes(1);
});

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("value missing");
  return value;
}

/** Another tab writes the key: its `localStorage` changes and this page gets a `storage` event. */
function otherTabWrites(key: string, value: string): void {
  localStorage.setItem(key, value);
  window.dispatchEvent(new StorageEvent("storage", { key, newValue: value }));
}

test("planning#308 a clear in another tab stays cleared: this page's next pick does not bring the old list back", async () => {
  const { addRecent, readRecents, RECENTS_KEY } = await fresh();
  addRecent(must(first));
  addRecent(must(second));
  otherTabWrites(RECENTS_KEY, "");
  expect(readRecents()).toEqual([]);
  addRecent(must(third));
  expect(readRecents()).toEqual([third]);
  expect(localStorage.getItem(RECENTS_KEY)).toBe(third);
});

test("planning#308 a change in another tab tells this page's subscribers; another key does not", async () => {
  const { RECENTS_KEY, subscribeRecents } = await fresh();
  const listener = vi.fn<() => void>();
  const stop = subscribeRecents(listener);
  otherTabWrites("msf:v1:pace", "slower");
  expect(listener).not.toHaveBeenCalled();
  otherTabWrites(RECENTS_KEY, must(first));
  expect(listener).toHaveBeenCalledTimes(1);
  window.dispatchEvent(new StorageEvent("storage", { key: null }));
  expect(listener).toHaveBeenCalledTimes(2);
  stop();
  otherTabWrites(RECENTS_KEY, "");
  expect(listener).toHaveBeenCalledTimes(2);
});

test("planning#308 full storage: the list still applies for this page", async () => {
  vi.spyOn(window, "localStorage", "get").mockReturnValue({
    length: 0,
    key: () => null,
    clear: () => {},
    getItem: () => null,
    setItem: () => {
      throw new DOMException("full", "QuotaExceededError");
    },
    removeItem: () => {},
  });
  const { addRecent, readRecents } = await fresh();
  addRecent(must(first));
  addRecent(must(second));
  expect(readRecents()).toEqual([second, first]);
});
