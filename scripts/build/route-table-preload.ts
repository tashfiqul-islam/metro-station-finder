/**
 * planning#207: the app's route table (`apps/web/src/routes.tsx`) is a lazy chunk, so a new screen does not grow the
 * entry. Loaded only by the entry's `import()`, it would add a serial network step before the first screen: the
 * entry, then the table, then the screen. This plugin links the table chunk and the chunks it statically imports as
 * `<link rel="modulepreload">` in the built `index.html`, so they download while the entry does. It adds HTML bytes,
 * no entry JS. The table's bytes count in every screen's bucket (`scripts/gates/bundle-budget.ts`).
 *
 * planning#244 (ADR-0036): the home screen, the route at `/`, is preloaded the same way, its chunks as module preloads
 * and its stylesheets as style preloads, so the first screen arrives in the entry's request wave instead of one wave
 * after the entry has run. Its bytes count in the "Home screen preload" first-visit bucket and in its screen bucket.
 */

/** The route table module, as Rolldown names a chunk's facade module (an absolute path, either slash). */
const ROUTE_TABLE = /(?:^|[\\/])src[\\/]routes\.tsx$/u;

/** The home screen module: the screen of the route at `/` in `apps/web/src/routes.tsx`. */
const HOME_SCREEN = /(?:^|[\\/])src[\\/]features[\\/]nearby[\\/]Nearby\.tsx$/u;

/** The parts of a Rolldown output chunk this plugin reads; Vite adds `viteMetadata` in a build. */
interface Chunk {
  readonly type: "chunk";
  readonly fileName: string;
  readonly facadeModuleId: string | null;
  readonly imports: readonly string[];
  readonly viteMetadata?: { readonly importedCss: ReadonlySet<string> };
}
export type Output = Chunk | { readonly type: "asset" };

const isChunk = (output: Output | undefined): output is Chunk => output?.type === "chunk";

/** A chunk and every chunk it statically imports, by file name. */
export function closure(bundle: Readonly<Record<string, Output>>, start: string): Set<string> {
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

/** The chunk whose facade module matches, or a thrown error naming what is missing. */
function facade(bundle: Readonly<Record<string, Output>>, module: RegExp, name: string): Chunk {
  const found = Object.values(bundle).find(
    (output): output is Chunk => isChunk(output) && module.test(output.facadeModuleId ?? ""),
  );
  if (found === undefined) throw new Error(`The build has no ${name} chunk`);
  return found;
}

/**
 * The stylesheets a chunk's static closure imports, in the order Vite's preload helper links them for an `import()` of
 * it: each chunk's static imports first, depth first, then its own stylesheets, each file once. The prerendered `/`
 * links them as stylesheets (planning#244), so the cascade is the one a rider gets when the screen loads lazily.
 */
function stylesheets(bundle: Readonly<Record<string, Output>>, start: string): Set<string> {
  const css = new Set<string>();
  const seen = new Set<string>();
  const visit = (file: string): void => {
    if (seen.has(file)) return;
    seen.add(file);
    const chunk = bundle[file];
    if (!isChunk(chunk)) throw new Error(`The bundle has no chunk ${file}`);
    for (const next of chunk.imports) visit(next);
    for (const sheet of chunk.viteMetadata?.importedCss ?? []) css.add(sheet);
  };
  visit(start);
  return css;
}

export interface Preloads {
  /** Chunks to link as module preloads. */
  readonly modules: string[];
  /** Stylesheets to link as style preloads. */
  readonly styles: string[];
}

/**
 * The files to preload: the route table chunk, the home screen chunk and their static imports, and the stylesheets
 * those import, minus what the HTML entry already loads. Throws when the bundle has no route table or home screen
 * chunk, so a rename cannot drop a preload unseen.
 */
export function routeTablePreloads(
  bundle: Readonly<Record<string, Output>>,
  entry: string,
): Preloads {
  const table = facade(bundle, ROUTE_TABLE, "route table (src/routes.tsx)");
  const home = facade(bundle, HOME_SCREEN, "home screen (src/features/nearby/Nearby.tsx)");
  const loaded = closure(bundle, entry);
  const modules = new Set([...closure(bundle, table.fileName), ...closure(bundle, home.fileName)]);
  const loadedCss = stylesheets(bundle, entry);
  const styles = new Set([
    ...stylesheets(bundle, table.fileName),
    ...stylesheets(bundle, home.fileName),
  ]);
  return {
    modules: [...modules].filter((file) => !loaded.has(file)),
    styles: [...styles].filter((file) => !loadedCss.has(file)),
  };
}

interface HtmlContext {
  readonly bundle?: Readonly<Record<string, Output>>;
  readonly chunk?: { readonly fileName: string };
}

const link = (attrs: Readonly<Record<string, string | boolean>>) => ({
  tag: "link",
  attrs,
  injectTo: "head" as const,
});

/** Vite plugin: the preload links, after Vite's own HTML processing, in the build only (dev has no bundle). */
export function routeTablePreloadPlugin() {
  return {
    name: "metro-route-table-preload",
    apply: "build" as const,
    transformIndexHtml: {
      order: "post" as const,
      handler: (_html: string, { bundle, chunk }: HtmlContext) => {
        if (bundle === undefined || chunk === undefined) return [];
        const { modules, styles } = routeTablePreloads(bundle, chunk.fileName);
        // `crossorigin` on both: Vite's preload helper adds a screen's stylesheets with crossOrigin "", so the
        // preloaded response is reused only in the same CORS mode.
        return [
          ...modules.map((file) =>
            link({ rel: "modulepreload", crossorigin: true, href: `/${file}` }),
          ),
          ...styles.map((file) =>
            link({ rel: "preload", as: "style", crossorigin: true, href: `/${file}` }),
          ),
        ];
      },
    },
  };
}
