import { act } from "@testing-library/react";
import { vi } from "vitest";

/**
 * Test support for lazy chunks, shared by the web tests (planning#206). It sits outside `src/`, like
 * `vitest.setup.ts`, because it is not product source.
 *
 * The first `import()` of a chunk loads and transforms its whole module graph (about 0.4 s alone, over 1 s on a
 * loaded machine, METRO-125), which a 1 s `findBy` cannot wait for. A test that renders a lazy boundary loads
 * the chunks first, in `beforeAll` with this hook timeout, and is left to wait only for what it checks.
 */
export const COLD_GRAPH_MS = 30_000;

/**
 * Loads each chunk's module graph, so the lazy boundary that imports it later resolves from the module cache.
 * The loaders are written in the test (`() => import("./shell/SectionNav")`) because a relative specifier resolves
 * against the file that writes it.
 */
export async function preloadLazy(...loads: readonly (() => Promise<unknown>)[]): Promise<void> {
  await Promise.all(loads.map((load) => load()));
}

/**
 * Lets every import the test started (a screen, the map layer, the shell's lazy parts) settle inside act
 * (planning#237). A test that ends as soon as it sees what it checks leaves those in flight; settled after it, they
 * land outside act. Await it in `afterEach`, before `cleanup()`.
 */
export async function settleImports(): Promise<void> {
  await act(async () => {
    await vi.dynamicImportSettled();
  });
}
