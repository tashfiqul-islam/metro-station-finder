import { vi } from "vitest";

/**
 * Full storage: reads give `saved`, every write throws. The page reaches it through the `localStorage` getter (a spy
 * on `Storage.prototype.setItem` does not reach happy-dom's store, so it would prove nothing).
 */
export function fullStorage(saved: Record<string, string> = {}) {
  const setItem = vi.fn<Storage["setItem"]>(() => {
    throw new DOMException("full", "QuotaExceededError");
  });
  const store: Storage = {
    length: 0,
    key: () => null,
    clear: () => {},
    getItem: (key) => saved[key] ?? null,
    setItem,
    removeItem: () => {},
  };
  const getter = vi.spyOn(window, "localStorage", "get").mockReturnValue(store);
  return { setItem, restore: () => getter.mockRestore() };
}
