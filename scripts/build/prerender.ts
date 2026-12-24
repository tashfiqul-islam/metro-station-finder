/**
 * Every route's built page carries its first screen as HTML, so a slow phone paints before the script arrives;
 * `main.tsx` then hydrates it. A server build of `apps/web/src/prerender.tsx` renders the pages (`prerender-run.ts`):
 * one per route, one per station and one per ordered pair of stations. Each page links only the route table's and its
 * own screen's files (`route-table-preload.ts`).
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
/** `/` aside: a route (`/fare`), a station's page (`/station/farmgate`) or a fare pair's (`/fare/uttara-north/motijheel`). */
const ROUTE_PATH =
  /^(?:\/[a-z][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)?|\/fare\/[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*)$/u;
const TITLE = /<title>[^<]*<\/title>/gu;
/** The three description tags (meta, Open Graph, X), each written across lines or not. */
const DESCRIPTIONS =
  /(<meta\s+(?:name="description"|property="og:description"|name="twitter:description")\s+content=")[^"]*"/gu;
const OG_TITLE = /(<meta\s+property="og:title"\s+content=")[^"]*"/gu;
/** The canonical link and `og:url`, both at the site root in the source `index.html`. */
const PAGE_URL =
  /(<link rel="canonical" href="|<meta property="og:url" content=")(https?:\/\/[^"/]+)\/"/gu;

const escapeHtml = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/** The file a page path is served from, following Cloudflare's `html_handling`. */
export const pageFile = (path: string) => (path === "/" ? "index.html" : `${path.slice(1)}.html`);

/**
 * One route's page, from the finished `index.html`, the route's prerender and the files it preloads. Throws when the
 * page or the markup is not what the app can hydrate or the CSP allows.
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
  // Firefox restores a control's state across a reload unless it is `autocomplete="off"`, and hydration keeps the
  // restored state, so the page would show a choice React does not hold.
  const restorable = (html.match(/<(?:input|textarea|select)\b[^>]*>/giu) ?? []).filter(
    (control) => !/\sautocomplete="off"/iu.test(control),
  );
  if (restorable.length > 0)
    throw new Error(`The prerender of ${path} holds a control without autocomplete="off"`);
  if (preloads.styles.length === 0) throw new Error(`The screen of ${path} links no stylesheet`);
  // Vite's preload helper uses CORS mode, and a later `import()` reuses these responses only in the same mode.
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
      // `main.tsx` hydrates only the page built for the URL it is at.
      .replace(EMPTY_ROOT, () => `<div id="root" data-page="${path}">${html}</div>`)
  );
}

/**
 * Problems in the pages just written: an asset placeholder Vite did not resolve, or a link to another route's screen.
 * `screens` maps each route path to its screen chunk and stylesheets.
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

/** The stations of the line that have no page of their own. */
export function missingStationPages(
  pages: ReadonlyMap<string, string>,
  stations: readonly { readonly id: string }[],
): string[] {
  return stations
    .map(({ id }) => `/station/${id}`)
    .filter((path) => !pages.has(path))
    .map((path) => `${pageFile(path)} is missing: every station has a page of its own`);
}

/** The ordered pairs of two stations that have no fare page. */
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

/** `sitemap.xml`: every prerendered page. The paths are the build's own (`ROUTE_PATH`), so they need no escaping. */
export function sitemap(paths: readonly string[], origin: string = SITE_ORIGIN): string {
  const urls = paths.map((path) => `  <url><loc>${origin}${path}</loc></url>\n`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}</urlset>\n`;
}

/** The longest one prerender process may run: a start allowance plus a share per page, since pairs grow as a square. */
export const runTimeoutMs = (pages: number): number => 30_000 + 200 * pages;

/**
 * Builds `src/prerender.tsx` for Node into a scratch folder of `dist/` and runs it at `/`, then at every page path
 * that run lists. The others share one process, since a process per page is far slower.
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

/** The pages `prerender-run.ts` printed, checked against `paths` so none is paired with another page's path. */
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
 * The Vite plugin, client build only. It runs after Vite's HTML plugin, so `index.html` is final, writes every page and
 * fails the build on a problem or a missing page.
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
