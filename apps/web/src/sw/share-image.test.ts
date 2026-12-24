import { describe, expect, test, vi } from "vitest";

import { route, attach, type CachesLike, type WorkerConfig, type WorkerScope } from "./worker";

/**
 * The share image is for link-preview crawlers. These tests prove only the worker side: a path that is not in the
 * precache is left alone. The precache list here is a fixture; `scripts/build/sw-plugin.test.ts` pins that the build
 * leaves `og/og-default.png` out of the real list.
 */
const ORIGIN = "https://metro.test";
const SHARE = `${ORIGIN}/og/og-default.png`;
const config: WorkerConfig = {
  version: "v1",
  precache: ["/", "/assets/app-1.js", "/theme-boot.js"],
  kill: false,
};
const shell = new Set(config.precache);

describe("a share image path outside the precache is not handled by the shell worker", () => {
  test("route passes it, as an image request and as a top-level navigation", () => {
    expect(route({ method: "GET", mode: "no-cors", url: SHARE }, ORIGIN, shell)).toBe("pass");
    expect(route({ method: "GET", mode: "navigate", url: SHARE }, ORIGIN, shell)).toBe("pass");
    expect(route({ method: "GET", mode: "cors", url: `${SHARE}?v=2` }, ORIGIN, shell)).toBe("pass");
  });

  test("the fetch handler leaves it to the browser: no response, no cache opened, no fetch", () => {
    const listeners = new Map<string, (event: never) => void>();
    const caches = {
      open: vi.fn<CachesLike["open"]>(),
      keys: vi.fn<CachesLike["keys"]>(),
      delete: vi.fn<CachesLike["delete"]>(),
    };
    const fetcher = vi.fn<WorkerScope["fetch"]>();
    const scope: WorkerScope = {
      caches,
      fetch: fetcher,
      location: { origin: ORIGIN },
      registration: { unregister: () => Promise.resolve(true) },
      clients: { claim: () => Promise.resolve() },
      skipWaiting: () => Promise.resolve(),
      setTimeout: vi.fn<WorkerScope["setTimeout"]>(),
      addEventListener: (type, listener) => {
        listeners.set(type, listener);
      },
    };
    attach(scope, config);
    const respondWith = vi.fn<(response: Promise<Response>) => void>();
    const handler = listeners.get("fetch");
    expect(handler).toBeDefined();
    Reflect.apply(handler ?? vi.fn<(event: never) => void>(), undefined, [
      { request: new Request(SHARE), respondWith },
    ]);
    expect(respondWith).not.toHaveBeenCalled();
    expect(caches.open).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
