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
 * The plugin that records each chunk's static closure, and the `resolveDependencies` that reads it. Vite calls
 * `resolveDependencies` from its own `generateBundle`; this plugin's runs first (`order: "pre"`). Rolldown hands each
 * plugin's `generateBundle` its own bundle view, whose chunk fields are read from the native binding, so the closures
 * are computed inside this hook and only plain file names are kept. A call with no closures recorded, or for a host
 * that has none, throws, so a change in Vite's order fails the build instead of shipping unfiltered lists.
 */
export function preloadDeps() {
  let closures: ReadonlyMap<string, ReadonlySet<string>> | null = null;
  const plugin = {
    name: "metro-preload-deps",
    apply: "build" as const,
    applyToEnvironment: (environment: { readonly name: string }) => environment.name === "client",
    generateBundle: {
      order: "pre" as const,
      handler(_options: unknown, output: Readonly<Record<string, Output>>) {
        closures = new Map(
          Object.entries(output)
            .filter(([, item]) => item.type === "chunk")
            .map(([file]) => [file, closure(output, file)] as const),
        );
      },
    },
  };
  const resolveDependencies = (_file: string, deps: string[], { hostId, hostType }: Context) => {
    // The HTML entry's own preloads: nothing has run yet, so each one is needed.
    if (hostType === "html") return deps;
    if (closures === null) throw new Error("preload-deps: no client bundle recorded");
    const loaded = closures.get(hostId);
    if (loaded === undefined) throw new Error(`preload-deps: the bundle has no chunk ${hostId}`);
    return deps.filter((dep) => !loaded.has(dep));
  };
  return { plugin, resolveDependencies };
}
