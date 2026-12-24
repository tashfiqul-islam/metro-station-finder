/**
 * Vite lists, beside each dynamic `import()`, the chunks to preload with it. That list also names chunks the importing
 * chunk has already loaded, which only adds bytes, so `build.modulePreload.resolveDependencies` drops them here.
 */

import { closure } from "./route-table-preload.ts";
import type { Output } from "./route-table-preload.ts";

interface Context {
  readonly hostId: string;
  readonly hostType: "html" | "js";
}

/**
 * The plugin that records each chunk's static closure, and the `resolveDependencies` that reads it. The closures are
 * computed inside the hook because Rolldown's bundle view must not be read after it returns. A missing closure throws,
 * so a change in Vite's order fails the build.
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
