/**
 * planning#207: the app's route table (`apps/web/src/routes.tsx`) is a lazy chunk, so a new screen does not grow the
 * entry. Loaded only by the entry's `import()`, it would add a serial network step before the first screen: the
 * entry, then the table, then the screen. Each built page links the table chunk and the chunks it statically imports
 * as `<link rel="modulepreload">` (`prerender.ts` writes them, planning#300), so they download while the entry does. It adds HTML bytes,
 * no entry JS.
 *
 * planning#244 (ADR-0036): the home screen, the route at `/`, is preloaded the same way, its chunks as module preloads
 * and its stylesheets as style preloads, so the first screen arrives in the entry's request wave instead of one wave
 * after the entry has run. Its bytes count in the total JS budget, not the first-visit one (`scripts/gates/bundle-budget.ts`).
 * planning#300: every other route's page does the same for its own screen only (`ROUTE_SCREENS`).
 */

/** The route table module, as Rolldown names a chunk's facade module (an absolute path, either slash). */
const ROUTE_TABLE = /(?:^|[\\/])src[\\/]routes\.tsx$/u;

/** A screen module under `src/features/`, as Rolldown names a chunk's facade module (either slash). */
const feature = (folder: string, file: string) =>
  new RegExp(`(?:^|[\\\\/])src[\\\\/]features[\\\\/]${folder}[\\\\/]${file}\\.tsx$`, "u");

/**
 * planning#300: each route's screen module, by the route's path in `apps/web/src/routes.tsx`. Every route page
 * preloads the route table and its own screen only. A route the prerender lists but this table lacks fails the build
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

/**
 * The screen module of a page path, or a thrown error naming the path. A station's page, `/station/<id>`, is its
 * route's (planning#305), and so is a fare pair's page, `/fare/<from>/<to>` (planning#306).
 */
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
  /** Stylesheets to link (as stylesheets: the prerendered page must paint styled, planning#244). */
  readonly styles: string[];
}

/** The screen chunk of a route path: its facade module is the route's screen module. */
export const screenChunk = (bundle: Readonly<Record<string, Output>>, path: string): Chunk =>
  facade(bundle, screenOf(path), `screen of ${path}`);

/**
 * The files a route's page preloads: the route table chunk, the route's screen chunk (the home screen's for `/`) and
 * their static imports, and the stylesheets those import, minus what the HTML entry already loads. The home page adds the
 * Maps adapter, so Google's script is asked for without a round trip for our own chunk first. Throws when the
 * bundle has no route table or screen chunk, so a rename cannot drop a preload unseen.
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
