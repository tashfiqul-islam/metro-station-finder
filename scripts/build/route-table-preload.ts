/**
 * planning#207: the app's route table (`apps/web/src/routes.tsx`) is a lazy chunk, so a new screen does not grow the
 * entry. Loaded only by the entry's `import()`, it would add a serial network step before the first screen: the
 * entry, then the table, then the screen. This plugin links the table chunk and the chunks it statically imports as
 * `<link rel="modulepreload">` in the built `index.html`, so they download while the entry does. It adds HTML bytes,
 * no entry JS. The table's bytes count in every screen's bucket (`scripts/gates/bundle-budget.ts`).
 */

/** The route table module, as Rolldown names a chunk's facade module (an absolute path, either slash). */
const ROUTE_TABLE = /(?:^|[\\/])src[\\/]routes\.tsx$/u;

/** The parts of a Rolldown output chunk this plugin reads. */
interface Chunk {
  readonly type: "chunk";
  readonly fileName: string;
  readonly facadeModuleId: string | null;
  readonly imports: readonly string[];
}
type Output = Chunk | { readonly type: "asset" };

const isChunk = (output: Output | undefined): output is Chunk => output?.type === "chunk";

/** A chunk and every chunk it statically imports, by file name. */
function closure(bundle: Readonly<Record<string, Output>>, start: string): Set<string> {
  const files = new Set<string>([start]);
  const pending = [start];
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    const chunk = bundle[file];
    if (!isChunk(chunk)) throw new Error(`The bundle has no chunk ${file}`);
    for (const next of chunk.imports)
      if (!files.has(next)) {
        files.add(next);
        pending.push(next);
      }
  }
  return files;
}

/**
 * The files to preload: the route table chunk and its static imports, minus what the HTML entry already loads.
 * Throws when the bundle has no route table chunk, so a rename cannot drop the preload unseen.
 */
export function routeTablePreloads(
  bundle: Readonly<Record<string, Output>>,
  entry: string,
): string[] {
  const table = Object.values(bundle).find(
    (output): output is Chunk => isChunk(output) && ROUTE_TABLE.test(output.facadeModuleId ?? ""),
  );
  if (table === undefined) throw new Error("The build has no route table chunk (src/routes.tsx)");
  const loaded = closure(bundle, entry);
  return [...closure(bundle, table.fileName)].filter((file) => !loaded.has(file));
}

interface HtmlContext {
  readonly bundle?: Readonly<Record<string, Output>>;
  readonly chunk?: { readonly fileName: string };
}

/** Vite plugin: the preload links, after Vite's own HTML processing, in the build only (dev has no bundle). */
export function routeTablePreloadPlugin() {
  return {
    name: "metro-route-table-preload",
    apply: "build" as const,
    transformIndexHtml: {
      order: "post" as const,
      handler: (_html: string, { bundle, chunk }: HtmlContext) =>
        bundle === undefined || chunk === undefined
          ? []
          : routeTablePreloads(bundle, chunk.fileName).map((file) => ({
              tag: "link",
              attrs: { rel: "modulepreload", crossorigin: true, href: `/${file}` },
              injectTo: "head" as const,
            })),
    },
  };
}
