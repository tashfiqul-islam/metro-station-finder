/**
 * The route table and every screen are lazy chunks, so a new screen does not grow the entry. Each built page links the
 * table's and its own screen's files, so they download with the entry and not after it has run. These bytes count in
 * the total JS budget, not the first-visit one (`scripts/gates/bundle-budget.ts`).
 */

/** The route table module, as Rolldown names a chunk's facade module (an absolute path, either slash). */
const ROUTE_TABLE = /(?:^|[\\/])src[\\/]routes\.tsx$/u;

/** A screen module under `src/features/`, as Rolldown names a chunk's facade module (either slash). */
const feature = (folder: string, file: string) =>
  new RegExp(`(?:^|[\\\\/])src[\\\\/]features[\\\\/]${folder}[\\\\/]${file}\\.tsx$`, "u");

/**
 * Each route's screen module, by its path in `apps/web/src/routes.tsx`. A route missing here fails the build
 * (`screenOf`), so a new screen cannot ship a page that preloads nothing of its own.
 */
export const ROUTE_SCREENS: Readonly<Record<string, RegExp>> = {
  "/": feature("nearby", "Nearby"),
  "/fare": feature("fare", "FareScreen"),
  "/line": feature("line", "LineScreen"),
  "/settings": feature("settings", "SettingsScreen"),
  "/station": feature("station", "StationScreen"),
  "/terms": feature("terms", "TermsScreen"),
};

/** The screen module of a page path. A station's page uses its route's screen, and so does a fare pair's. */
export function screenOf(path: string): RegExp {
  const route = path.replace(/^(\/[^/]+)\/[^/]+$|^(\/fare)\/[^/]+\/[^/]+$/u, "$1$2");
  const screen = Object.hasOwn(ROUTE_SCREENS, route) ? ROUTE_SCREENS[route] : undefined;
  if (screen === undefined)
    throw new Error(`No screen module for route ${path} (scripts/build/route-table-preload.ts)`);
  return screen;
}

/** The Maps adapter's lazy chunk, which only the home page loads on open (`mapLoadsGoogle` in `routes.tsx`). */
const MAPS_ADAPTER = /(?:^|[\\/])src[\\/]adapters[\\/]maps[\\/]index\.ts$/u;

/** The parts of a Rolldown output chunk this plugin reads; Vite adds `viteMetadata` in a build. */
export interface Chunk {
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
 * The stylesheets of a chunk's static closure, in the order Vite links them for an `import()` of it: static imports
 * first, depth first, then its own. The prerendered page then has the same cascade as a lazily loaded screen.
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

interface Preloads {
  /** Chunks to link as module preloads. */
  readonly modules: string[];
  /** Stylesheets to link. */
  readonly styles: string[];
}

/** The screen chunk of a route path: its facade module is the route's screen module. */
export const screenChunk = (bundle: Readonly<Record<string, Output>>, path: string): Chunk =>
  facade(bundle, screenOf(path), `screen of ${path}`);

/**
 * The files a route's page links: the route table, its screen and their static imports and stylesheets, minus what the
 * entry already loads. The home page adds the Maps adapter, so Google's script is asked for without a round trip for our
 * own chunk first. Throws when a chunk is missing, so a rename cannot drop a preload unseen.
 */
export function routeTablePreloads(
  bundle: Readonly<Record<string, Output>>,
  entry: string,
  path = "/",
): Preloads {
  const table = facade(bundle, ROUTE_TABLE, "route table (src/routes.tsx)");
  const home = screenChunk(bundle, path);
  const loaded = closure(bundle, entry);
  const modules = new Set([
    ...closure(bundle, table.fileName),
    ...closure(bundle, home.fileName),
    ...(path === "/" ? closure(bundle, facade(bundle, MAPS_ADAPTER, "Maps adapter").fileName) : []),
  ]);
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
