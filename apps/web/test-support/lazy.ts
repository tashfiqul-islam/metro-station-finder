import { act } from "@testing-library/react";
import { vi } from "vitest";

/**
 * Test support for lazy chunks, outside `src/` because it is not product source.
 *
 * The first `import()` of a chunk loads and transforms its whole module graph, which can outlast a 1 s `findBy` on a
 * loaded machine. A test that renders a lazy boundary loads the chunks first, in `beforeAll` with this hook timeout,
 * and is left to wait only for what it checks.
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
 * Lets every import the test started (a screen, the map layer, the shell's lazy parts) settle inside act; settled
 * after the test, they land outside it. Await it in `afterEach`, before `cleanup()`.
 */
export async function settleImports(): Promise<void> {
  await act(async () => {
    await vi.dynamicImportSettled();
  });
}
