/**
 * planning#244 (ADR-0037), planning#300: every route's built page carries its first screen as HTML, so a slow phone
 * paints it as soon as the HTML and its stylesheets arrive; `main.tsx` then hydrates it, so the first paint stays the
 * LCP. A server build of `apps/web/src/prerender.tsx` renders each page on a happy-dom document (`prerender-run.ts`).
 * `index.html` serves `/`, `<path>.html` every other route (Cloudflare serves `/fare` from `fare.html`), and
 * `station/<id>.html` (planning#305) and `fare/<from>/<to>.html` (planning#306) each station and ordered pair. The root
 * carries the URL its markup is for (`data-page`); `main.tsx` hydrates only there. Pages are written in
 * `generateBundle` from the finished `index.html`, each linking only the route table's and its own screen's files
 * (`route-table-preload.ts`), with its own title, canonical URL and `og:url`.
 */

import { execFile } from "node:child_process";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import react from "@vitejs/plugin-react";
import { build } from "vite";

import { baselineDataset } from "../../packages/core/src/stations/dataset.ts";
import { routeTablePreloads, screenChunk } from "./route-table-preload.ts";
import type { Output } from "./route-table-preload.ts";
import { SITE_ORIGIN } from "./site-origin.ts";

const run = promisify(execFile);

/** What `apps/web/src/prerender.tsx` returns for the page at one path. */
export interface Prerendered {
  readonly html: string;
  readonly title: string;
  readonly description: string;
  readonly paths: readonly string[];
}

/** One route's prerender: its path, its document title, its description and the markup of `#root`. */
export interface RenderedPage {
  readonly path: string;
  readonly title: string;
  readonly description: string;
  readonly html: string;
}

const EMPTY_ROOT = '<div id="root"></div>';
/**
 * `/` aside, one lowercase segment (a route), a station's page under its route (`/station/farmgate`, planning#305), or
 * a fare pair's page (`/fare/uttara-north/motijheel`, planning#306).
 */
const ROUTE_PATH =
  /^(?:\/[a-z][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)?|\/fare\/[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*)$/u;
const TITLE = /<title>[^<]*<\/title>/gu;
/** planning#348 m4: the three description tags (meta, Open Graph, X) and `og:title`, each written across lines or not. */
const DESCRIPTIONS =
  /(<meta\s+(?:name="description"|property="og:description"|name="twitter:description")\s+content=")[^"]*"/gu;
const OG_TITLE = /(<meta\s+property="og:title"\s+content=")[^"]*"/gu;
/** The canonical link and `og:url`, both at the site root in the source `index.html` (`%SITE_ORIGIN%/`). */
const PAGE_URL =
  /(<link rel="canonical" href="|<meta property="og:url" content=")(https?:\/\/[^"/]+)\/"/gu;

const escapeHtml = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/**
 * The file a page path is served from: `index.html` for `/`, else `fare.html` for `/fare` and `station/farmgate.html`
 * for `/station/farmgate` (Cloudflare's `html_handling` serves a nested `.html` file at its path the same way).
 */
export const pageFile = (path: string) => (path === "/" ? "index.html" : `${path.slice(1)}.html`);

/**
 * One route's page, from the finished `index.html` (no preloads of any screen yet), the route's prerender and the
 * files it preloads. Throws when the markup holds anything the page must not: a Suspense boundary (React would
 * replace it and report a recoverable error), a script (CSP), a `<style>` element or a `style` attribute (CSP,
 * ADR-0021); when the page has no single empty root, title, canonical link or `og:url`; when the route has no
 * stylesheet of its own; or when the path is not `/` or one lowercase segment.
 */
export function routePage(
  shell: string,
  { path, title, description, html }: RenderedPage,
  preloads: { readonly modules: readonly string[]; readonly styles: readonly string[] },
): string {
  if (path !== "/" && !ROUTE_PATH.test(path))
    throw new Error(`Not a route, station or fare page path: ${path}`);
  if (shell.split(EMPTY_ROOT).length !== 2) throw new Error("index.html has no single empty #root");
  if ((shell.match(TITLE) ?? []).length !== 1) throw new Error("index.html has no single <title>");
  if ((shell.match(DESCRIPTIONS) ?? []).length !== 3)
    throw new Error("index.html has no single description, og:description and twitter:description");
  if ((shell.match(OG_TITLE) ?? []).length !== 1)
    throw new Error("index.html has no single og:title");
  if ((shell.match(PAGE_URL) ?? []).length !== 2)
    throw new Error("index.html has no single root canonical link and og:url");
  if (html === "") throw new Error(`The prerender of ${path} drew nothing`);
  if (html.includes("<!--$")) throw new Error(`The prerender of ${path} holds a Suspense boundary`);
  if (/<script\b/iu.test(html)) throw new Error(`The prerender of ${path} holds a script`);
  if (/<style\b/iu.test(html)) throw new Error(`The prerender of ${path} holds a style element`);
  if (/\sstyle=/iu.test(html)) throw new Error(`The prerender of ${path} holds a style attribute`);
  // Firefox restores a control's state across a reload unless it is `autocomplete="off"` (MDN), and hydration keeps
  // the restored state, so the page would show a choice React does not hold (planning#300).
  const restorable = (html.match(/<(?:input|textarea|select)\b[^>]*>/giu) ?? []).filter(
    (control) => !/\sautocomplete="off"/iu.test(control),
  );
  if (restorable.length > 0)
    throw new Error(`The prerender of ${path} holds a control without autocomplete="off"`);
  if (preloads.styles.length === 0) throw new Error(`The screen of ${path} links no stylesheet`);
  // `crossorigin` on both: Vite's preload helper adds a screen's stylesheets with crossOrigin "", so a later
  // `import()` of the screen reuses these responses only in the same CORS mode.
  const links = [
    ...preloads.modules.map(
      (file) => `    <link rel="modulepreload" crossorigin href="/${file}">\n`,
    ),
    ...preloads.styles.map((file) => `    <link rel="stylesheet" crossorigin href="/${file}">\n`),
  ].join("");
  return (
    shell
      .replaceAll(TITLE, () => `<title>${escapeHtml(title)}</title>`)
      .replaceAll(DESCRIPTIONS, (_all, before: string) => `${before}${escapeHtml(description)}"`)
      .replaceAll(OG_TITLE, (_all, before: string) => `${before}${escapeHtml(title)}"`)
      .replaceAll(PAGE_URL, (_all, before: string, origin: string) =>
        path === "/" ? `${before}${origin}/"` : `${before}${origin}${path}"`,
      )
      .replace("</head>", () => `${links}  </head>`)
      // `main.tsx` hydrates only the page built for the URL it is at (planning#305).
      .replace(EMPTY_ROOT, () => `<div id="root" data-page="${path}">${html}</div>`)
  );
}

/**
 * The build's own check of the pages it wrote (planning#300): fails on an asset placeholder Vite did not resolve
 * (`__VITE_ASSET__`, which a browser requests and gets the SPA page back), or on a page that preloads or links
 * another route's screen chunk or stylesheet. `screens` maps each route path to its screen chunk and stylesheets.
 */
export function pageProblems(
  pages: ReadonlyMap<string, string>,
  screens: ReadonlyMap<string, readonly string[]>,
): string[] {
  const problems: string[] = [];
  for (const [path, page] of pages) {
    if (page.includes("__VITE_ASSET__"))
      problems.push(`${pageFile(path)} holds an unresolved asset placeholder (__VITE_ASSET__)`);
    const own = new Set(screens.get(path) ?? []);
    for (const [other, files] of screens)
      for (const file of files)
        if (other !== path && !own.has(file) && page.includes(`href="/${file}"`))
          problems.push(`${pageFile(path)} links ${file}, a file of the screen of ${other}`);
  }
  return problems;
}

/**
 * planning#305: every station of the line has its own prerendered page, `/station/<id>`. The pages the build lacks,
 * each named; the dataset is the source, so a station added without a page fails the build.
 */
export function missingStationPages(
  pages: ReadonlyMap<string, string>,
  stations: readonly { readonly id: string }[],
): string[] {
  return stations
    .map(({ id }) => `/station/${id}`)
    .filter((path) => !pages.has(path))
    .map((path) => `${pageFile(path)} is missing: every station has a page of its own`);
}

/**
 * planning#306: every ordered pair of two stations has its own prerendered fare page, `/fare/<from>/<to>`. The pages
 * the build lacks, each named; the dataset is the source, so a station added without its pairs fails the build.
 */
export function missingFarePages(
  pages: ReadonlyMap<string, string>,
  stations: readonly { readonly id: string }[],
): string[] {
  return stations
    .flatMap(({ id: from }) =>
      stations.flatMap(({ id: to }) => (to === from ? [] : [`/fare/${from}/${to}`])),
    )
    .filter((path) => !pages.has(path))
    .map((path) => `${pageFile(path)} is missing: every pair of stations has a fare page`);
}

/**
 * planning#348 m4: `sitemap.xml`, every prerendered page at the site's origin, in the order the pages were rendered.
 * Paths are the build's own (`ROUTE_PATH` shapes), so they need no escaping.
 */
export function sitemap(paths: readonly string[], origin: string = SITE_ORIGIN): string {
  const urls = paths.map((path) => `  <url><loc>${origin}${path}</loc></url>\n`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}</urlset>\n`;
}

/**
 * The longest one prerender process may run before the build fails: a fixed allowance for the start, plus a share for
 * each page it renders, so a dataset with more stations (pairs grow as its square) does not outgrow it.
 */
export const runTimeoutMs = (pages: number): number => 30_000 + 200 * pages;

/**
 * Builds `src/prerender.tsx` for Node, every dependency bundled, into a scratch folder of `dist/` (removed afterwards),
 * and runs it at `/`, then at every page path that run lists, on a happy-dom document moved to each path in turn
 * (`prerender-run.ts`). Each run is a process of its own, so the document's globals never reach this one.
 * planning#306: the other pages render in one process, not one each: a process per page took about a minute for 260
 * pages on a 2-core runner, one process about 2 s here. A page renders the same markup there as in a process of its
 * own (all 261 pages compared byte for byte, planning#306): the module state the prerender keeps, the route table and
 * each screen's import, is the same for every page.
 */
export async function renderInNode(root: string): Promise<RenderedPage[]> {
  const outDir = join(root, "dist", ".prerender");
  try {
    await build({
      configFile: false,
      root,
      envDir: "../..",
      mode: "production",
      logLevel: "silent",
      plugins: [react()],
      ssr: { noExternal: true },
      build: { ssr: "src/prerender.tsx", outDir, emptyOutDir: true, minify: false },
    });
    const renderAll = async (
      paths: readonly string[],
    ): Promise<(Prerendered & { readonly path: string })[]> => {
      const { stdout } = await run(
        process.execPath,
        [join(import.meta.dirname, "prerender-run.ts"), join(outDir, "prerender.js"), ...paths],
        { cwd: root, timeout: runTimeoutMs(paths.length), maxBuffer: 64 * 1024 * 1024 },
      );
      return pagesOf(stdout, paths);
    };
    const [home] = await renderAll(["/"]);
    if (home === undefined) throw new Error("The prerender returned an unexpected shape");
    const others = await renderAll(home.paths);
    return [home, ...others].map(({ path, title, description, html }) => ({
      path,
      title,
      description,
      html,
    }));
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
}

/**
 * The pages `prerender-run.ts` printed for `paths`: a JSON array of `{ path, page }`, one per path asked, in that
 * order. Throws on any other shape, so a page is never paired with another page's path.
 */
export function pagesOf(
  stdout: string,
  paths: readonly string[],
): (Prerendered & { readonly path: string })[] {
  const results: unknown = JSON.parse(stdout);
  if (!Array.isArray(results)) throw new Error("The prerender returned an unexpected shape");
  const pages = results.map(pageOf);
  if (pages.map(({ path }) => path).join("\n") !== paths.join("\n"))
    throw new Error("The prerender did not return its pages in the order asked");
  return pages;
}

/** One page from `prerender-run.ts` (`{ path, page }`): its path and what the prerender returned there. */
function pageOf(value: unknown): Prerendered & { readonly path: string } {
  const field = (name: string): unknown =>
    typeof value === "object" && value !== null ? Reflect.get(value, name) : undefined;
  const path = field("path");
  const page = field("page");
  if (typeof path !== "string" || !isPrerendered(page))
    throw new Error("The prerender returned an unexpected shape");
  return { path, ...page };
}

function isPrerendered(value: unknown): value is Prerendered {
  if (typeof value !== "object" || value === null) return false;
  const html: unknown = Reflect.get(value, "html");
  const title: unknown = Reflect.get(value, "title");
  const description: unknown = Reflect.get(value, "description");
  const paths: unknown = Reflect.get(value, "paths");
  return (
    typeof html === "string" &&
    typeof title === "string" &&
    typeof description === "string" &&
    Array.isArray(paths) &&
    paths.every((path: unknown) => typeof path === "string")
  );
}

/** A bundle asset with text source, as Vite's HTML plugin emits `index.html`. */
interface Asset {
  readonly type: "asset";
  source: string;
}
type BundleItem = Output | Asset | (Output & { readonly isEntry?: boolean });

interface Emitter {
  emitFile(file: { type: "asset"; fileName: string; source: string }): string;
}

const isTextAsset = (item: BundleItem | undefined): item is Asset =>
  item?.type === "asset" && typeof Reflect.get(item, "source") === "string";

/** The finished `index.html` asset Vite's HTML plugin wrote into the bundle. */
function shellAsset(bundle: Readonly<Record<string, BundleItem>>): Asset {
  const asset = bundle["index.html"];
  if (!isTextAsset(asset)) throw new Error("prerender: the bundle has no index.html");
  return asset;
}

/**
 * The Vite plugin, client build only. `generateBundle` (after Vite's HTML plugin, so `index.html` is final) renders
 * every route and writes its page: `index.html` in place, the others as new assets. It fails the build on any
 * `pageProblems` and on a station with no page (`missingStationPages`). `render` and `stations` are injectable for
 * tests.
 */
export function prerenderPlugin(
  render: (root: string) => Promise<RenderedPage[]> = renderInNode,
  stations: readonly { readonly id: string }[] = baselineDataset.stations,
) {
  let root = "";
  return {
    name: "metro-prerender",
    apply: "build" as const,
    applyToEnvironment: (environment: { readonly name: string }) => environment.name === "client",
    configResolved(config: { readonly root: string }) {
      root = config.root;
    },
    generateBundle: {
      order: "post" as const,
      async handler(this: Emitter, _options: unknown, bundle: Record<string, BundleItem>) {
        const shell = shellAsset(bundle);
        const source = shell.source;
        const entries = Object.values(bundle).filter(
          (item) => item.type === "chunk" && "isEntry" in item && item.isEntry,
        );
        const [entry] = entries;
        if (entries.length !== 1 || entry?.type !== "chunk")
          throw new Error("prerender: the client build has no single entry chunk");
        const outputs: Readonly<Record<string, Output>> = bundle;
        const rendered = await render(root);
        const pages = new Map<string, string>();
        const screens = new Map<string, readonly string[]>();
        for (const page of rendered) {
          const facade = screenChunk(outputs, page.path);
          screens.set(page.path, [facade.fileName, ...(facade.viteMetadata?.importedCss ?? [])]);
          pages.set(
            page.path,
            routePage(source, page, routeTablePreloads(outputs, entry.fileName, page.path)),
          );
        }
        const problems = [
          ...pageProblems(pages, screens),
          ...missingStationPages(pages, stations),
          ...missingFarePages(pages, stations),
        ];
        if (problems.length > 0) throw new Error(`prerender: ${problems.join("; ")}`);
        for (const [path, page] of pages)
          if (path === "/") shell.source = page;
          else this.emitFile({ type: "asset", fileName: pageFile(path), source: page });
        this.emitFile({
          type: "asset",
          fileName: "sitemap.xml",
          source: sitemap([...pages.keys()]),
        });
      },
    },
  };
}
