/**
 * planning#265: Vite writes, beside each dynamic `import()`, the list of chunks to preload with it (`__vite__mapDeps`).
 * The list is the imported chunk's whole static closure, so it also names every chunk the importing chunk already
 * imports statically: the entry, React's JSX runtime and the station id chunk appear in every screen's list in the
 * route table. Those chunks have run before the importing chunk can run (ES module order), so listing them only
 * adds bytes. `build.modulePreload.resolveDependencies` drops them. It receives JS chunks only; stylesheets keep
 * Vite's own list.
 */

import { closure } from "./route-table-preload.ts";
import type { Output } from "./route-table-preload.ts";

interface Context {
  readonly hostId: string;
  readonly hostType: "html" | "js";
}

/**
 * The plugin that records the client bundle, and the `resolveDependencies` that reads it. Vite calls
 * `resolveDependencies` from its own `generateBundle`; this plugin's runs first (`order: "pre"`) and keeps the same
 * bundle object. A call with no bundle recorded, or for a host the bundle lacks, throws, so a change in Vite's order
 * fails the build instead of shipping unfiltered lists.
 */
export function preloadDeps() {
  let bundle: Readonly<Record<string, Output>> | null = null;
  const plugin = {
    name: "metro-preload-deps",
    apply: "build" as const,
    applyToEnvironment: (environment: { readonly name: string }) => environment.name === "client",
    generateBundle: {
      order: "pre" as const,
      handler(_options: unknown, output: Readonly<Record<string, Output>>) {
        bundle = output;
      },
    },
  };
  const resolveDependencies = (_file: string, deps: string[], { hostId, hostType }: Context) => {
    // The HTML entry's own preloads: nothing has run yet, so each one is needed.
    if (hostType === "html") return deps;
    if (bundle === null) throw new Error("preload-deps: no client bundle recorded");
    const loaded = closure(bundle, hostId);
    return deps.filter((dep) => !loaded.has(dep));
  };
  return { plugin, resolveDependencies };
}
