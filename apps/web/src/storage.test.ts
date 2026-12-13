import { afterEach, expect, test, vi } from "vitest";

import { readStored, stored, writeStored } from "./storage";
import type { Store } from "./storage";

const isColour = (value: unknown): value is "red" | "blue" => value === "red" || value === "blue";
/** A guard that refuses every value at run time, whatever the type says. */
const refusesAll = (value: unknown): value is "red" => value === Symbol.for("never");
const anyText = (value: unknown): value is string => typeof value === "string";

/** An in-memory store, so each test starts empty. */
function memory(
  initial: Record<string, string> = {},
): Store & { readonly data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

test("METRO-169 an entry's key carries the format version", () => {
  expect(stored("colour", isColour).key).toBe("msf:v1:colour");
  expect(stored("colour", isColour)).not.toHaveProperty("legacyKey");
  expect(stored("colour", isColour, "old").legacyKey).toBe("old");
});

test("METRO-169 a read gives an accepted value and null for a missing or refused one", () => {
  const entry = stored("colour", isColour);
  expect(readStored(entry, memory({ "msf:v1:colour": "red" }))).toBe("red");
  expect(readStored(entry, memory({ "msf:v1:colour": "green" }))).toBeNull();
  expect(readStored(entry, memory())).toBeNull();
  expect(readStored(entry, null)).toBeNull();
});

test("METRO-169 the first read moves a legacy value to the versioned key; a refused legacy value stays", () => {
  const entry = stored("colour", isColour, "old-colour");
  const store = memory({ "old-colour": "blue" });
  expect(readStored(entry, store)).toBe("blue");
  expect([...store.data]).toEqual([["msf:v1:colour", "blue"]]);
  const stray = memory({ "old-colour": "green" });
  expect(readStored(entry, stray)).toBeNull();
  expect([...stray.data]).toEqual([["old-colour", "green"]]);
  // A value under the new key wins; the legacy one is not read.
  const both = memory({ "msf:v1:colour": "red", "old-colour": "blue" });
  expect(readStored(entry, both)).toBe("red");
});

test("METRO-169 a write saves an accepted value and throws on a refused one", () => {
  const store = memory();
  writeStored(stored("colour", isColour), "red", store);
  expect(store.data.get("msf:v1:colour")).toBe("red");
  expect(() => writeStored(stored("none", refusesAll), "red", store)).toThrow(RangeError);
});

test("METRO-169 privacy: a value that looks like a position is never written, whatever the entry accepts", () => {
  const store = memory();
  for (const value of ["12.34,56.78", "12.3", "1, 2"])
    expect(() => writeStored(stored("note", anyText), value, store), value).toThrow(
      "Refused a value for storage",
    );
  expect(store.data.size).toBe(0);
});

test("METRO-169 blocked or throwing storage reads as null and a write is ignored", () => {
  const throwing: Store = {
    getItem: () => {
      throw new DOMException("blocked", "SecurityError");
    },
    setItem: () => {
      throw new DOMException("full", "QuotaExceededError");
    },
    removeItem: () => {
      throw new DOMException("blocked", "SecurityError");
    },
  };
  const entry = stored("colour", isColour);
  expect(readStored(entry, throwing)).toBeNull();
  expect(() => writeStored(entry, "red", throwing)).not.toThrow();
  expect(() => writeStored(entry, "red", null)).not.toThrow();
  vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  expect(readStored(entry)).toBeNull();
  expect(() => writeStored(entry, "red")).not.toThrow();
});

test("METRO-169 by default the seam uses window.localStorage", () => {
  const entry = stored("colour", isColour);
  writeStored(entry, "blue");
  expect(localStorage.getItem("msf:v1:colour")).toBe("blue");
  expect(readStored(entry)).toBe("blue");
});

test("METRO-169 a legacy value is still returned when the move to the new key cannot be written", () => {
  const entry = stored("colour", isColour, "old-colour");
  const store = memory({ "old-colour": "blue" });
  const full: Store = {
    ...store,
    setItem: () => {
      throw new DOMException("full", "QuotaExceededError");
    },
  };
  expect(readStored(entry, full)).toBe("blue");
  // Nothing moved: the legacy value stays for the next read and for theme-boot.js.
  expect([...store.data]).toEqual([["old-colour", "blue"]]);
});
