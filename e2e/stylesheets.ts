import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Page } from "@playwright/test";

import { ROUTE_SCREENS } from "../scripts/build/route-table-preload";
import { firstVisitFiles, parseManifest } from "../scripts/gates/bundle-budget";
import type { Manifest } from "../scripts/gates/bundle-budget";

/**
 * Stylesheet rules for a page of the built app, read from the build the smoke run serves and its Vite manifest:
 *
 * - every stylesheet is a linked first-party file under `/assets/`, and has loaded;
 * - no stylesheet is loaded twice;
 * - the page's HTML links exactly the CSS of the entry, the route table and the screen it prerenders, so its markup
 *   paints styled;
 * - each shown screen's stylesheets have loaded, and none that only other screens need has.
 *
 * A screen is a chunk the route table (`src/routes.tsx`) loads. Inline styles are the header tests' to check.
 */
export interface Styling {
  /** Pathnames of the `<link rel="stylesheet">` elements, in DOM order. */
  readonly linked: readonly string[];
  /**
   * Each loaded `document.styleSheets` entry (one with rules): its pathname when same-origin, else its full URL;
   * `inline` without one.
   */
  readonly sheets: readonly string[];
  readonly styleElements: number;
  readonly styleAttributes: number;
  /** Pathnames of the stylesheets the served HTML links. */
  readonly htmlLinked: readonly string[];
  /** The served HTML carries prerendered markup in `#root`. */
  readonly prerendered: boolean;
  /** The route the served HTML was prerendered for (its `data-page`), else the pathname it was loaded from. */
  readonly page: string;
}

/**
 * The page's stylesheets, once each linked one has loaded or failed. A lazy chunk's `<link>` is in the DOM before its
 * sheet loads, and another chunk can add its link at any moment, so the wait repeats until none is pending and reads
 * the DOM in that same task. A link that failed earlier fires nothing more, so the wait ends after 2 s at most.
 */
export async function readStyling(page: Page): Promise<Styling> {
  const dom = await page.evaluate(async () => {
    const deadline = performance.now() + 2000;
    const settled = new WeakSet<HTMLLinkElement>();
    const pending = (): HTMLLinkElement[] =>
      [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].filter(
        (link) => link.sheet === null && !settled.has(link),
      );
    for (let waiting = pending(); waiting.length > 0; waiting = pending()) {
      const left = deadline - performance.now();
      if (left <= 0) break;
      await Promise.race([
        Promise.all(
          waiting.map(
            async (link) =>
              new Promise((resolve) => {
                const done = (): void => {
                  settled.add(link);
                  resolve(null);
                };
                link.addEventListener("load", done, { once: true });
                link.addEventListener("error", done, { once: true });
              }),
          ),
        ),
        new Promise((resolve) => setTimeout(resolve, left)),
      ]);
    }
    return {
      linked: [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].map(
        (link) => link.href,
      ),
      // Chromium keeps a sheet for a file it refused (a 404, a wrong MIME type) and throws on reading its rules, so a
      // sheet without readable rules did not load.
      sheets: [...document.styleSheets]
        .filter((sheet) => {
          try {
            return sheet.cssRules.length > 0;
          } catch {
            return false;
          }
        })
        .map((sheet) => sheet.href),
      styleElements: document.querySelectorAll("style").length,
      // Google's map element writes inline styles through the CSSOM; ours never do. Our own marks sit inside it and
      // are still counted.
      styleAttributes: document.querySelectorAll(
        "[style]:not(.gmap, .gmap *), .map__marks[style], .map__marks [style]",
      ).length,
    };
  });
  // The HTML this document was loaded from: an in-page navigation keeps the document it started with.
  const loadedFrom = await page.evaluate(
    () => new URL(performance.getEntriesByType("navigation")[0]?.name ?? location.href).pathname,
  );
  const html = await (await page.request.get(loadedFrom)).text();
  const htmlLinked = [...html.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*>/gu)].map((match) => {
    const href = /\bhref="([^"]+)"/u.exec(match[0])?.[1] ?? "";
    return new URL(href, page.url()).pathname;
  });
  const origin = new URL(page.url()).origin;
  const own = (href: string): string => {
    const url = new URL(href);
    return url.origin === origin ? url.pathname : url.href;
  };
  return {
    linked: dom.linked.map(own),
    sheets: dom.sheets.map((href) => (href === null ? "inline" : own(href))),
    styleElements: dom.styleElements,
    styleAttributes: dom.styleAttributes,
    htmlLinked,
    prerendered: !html.includes('<div id="root"></div>'),
    // A 404 under `station/` or `fare/` is that route's page, whose root names the route it was built for.
    page: /<div id="root" data-page="([^"?]+)"/u.exec(html)?.[1] ?? loadedFrom,
  };
}

/** The built client's Vite manifest, read from disk (the smoke run builds it before serving). */
export function builtManifest(): Manifest {
  const manifest = parseManifest(
    readFileSync(join(process.cwd(), "apps/web/dist/client/.vite/manifest.json"), "utf8"),
  );
  if (manifest === null) throw new Error("The built client has no readable Vite manifest");
  return manifest;
}

/** The stylesheets a set of manifest keys loads: each key's CSS and its static imports' CSS, as `/assets/` paths. */
function cssOf(manifest: Manifest, roots: readonly string[]): Set<string> {
  const css = new Set<string>();
  const seen = new Set(roots);
  const pending = [...roots];
  for (let key = pending.pop(); key !== undefined; key = pending.pop()) {
    const chunk = manifest.get(key);
    if (chunk === undefined) throw new Error(`The manifest has no key ${key}`);
    for (const file of chunk.css) css.add(`/${file}`);
    if (chunk.file.endsWith(".css")) css.add(`/${chunk.file}`);
    for (const next of chunk.imports)
      if (!seen.has(next)) {
        seen.add(next);
        pending.push(next);
      }
  }
  return css;
}

const duplicates = (items: readonly string[]): string[] =>
  [...new Set(items.filter((item, index) => items.indexOf(item) !== index))].toSorted();

/**
 * Every rule a page breaks, as fixed text naming the stylesheets; empty when it breaks none. `shown` lists the
 * manifest keys of the screens the page has shown (`src/features/nearby/Nearby.tsx`).
 */
export function stylesheetProblems(
  styling: Styling,
  manifest: Manifest,
  shown: readonly string[],
): string[] {
  const problems: string[] = [];
  const foreign = [...styling.linked, ...styling.sheets].filter(
    (sheet) => !/^\/assets\/[^/]+\.css$/u.test(sheet),
  );
  if (foreign.length > 0)
    problems.push(
      `Not a first-party stylesheet under /assets/: ${[...new Set(foreign)].join(", ")}`,
    );
  const twice = [...duplicates(styling.linked), ...duplicates(styling.sheets)];
  if (twice.length > 0) problems.push(`Loaded twice: ${[...new Set(twice)].join(", ")}`);

  const entry = firstVisitFiles(manifest);
  if (entry === null) throw new Error("The manifest has no index.html entry");
  const entryCss = [...entry].filter((file) => file.endsWith(".css")).map((file) => `/${file}`);
  // The app's entry has its own stylesheet; without one, the HTML and entry rules below would pass vacuously.
  if (entryCss.length === 0) problems.push("The entry has no stylesheet");
  const screens = manifest.get("src/routes.tsx")?.dynamicImports ?? [];
  // The screen the served page prerenders: its route's, or the home screen's for `/`.
  const pageRoute = Object.hasOwn(ROUTE_SCREENS, styling.page) ? styling.page : "/";
  const pageScreen = screens.find((key) => ROUTE_SCREENS[pageRoute]?.test(key) === true);
  if (pageScreen === undefined) throw new Error(`No screen of this build for ${pageRoute}`);
  const html = [...styling.htmlLinked].toSorted();
  const expected = [
    ...new Set([
      ...entryCss,
      ...(styling.prerendered ? cssOf(manifest, ["src/routes.tsx", pageScreen]) : []),
    ]),
  ].toSorted();
  if (JSON.stringify(html) !== JSON.stringify(expected))
    problems.push(
      `The HTML links ${html.join(", ") || "nothing"}, not ${styling.prerendered ? `the entry's and ${pageScreen}'s` : "the entry's"} CSS ${expected.join(", ")}`,
    );

  // Loaded means in `document.styleSheets`: a `<link>` whose file failed has no sheet there.
  const loaded = new Set(styling.sheets);
  const unloaded = [...new Set(styling.linked)].filter((file) => !loaded.has(file));
  if (unloaded.length > 0) problems.push(`Linked but not loaded: ${unloaded.join(", ")}`);
  const entryMissing = entryCss.filter((file) => !loaded.has(file));
  if (entryMissing.length > 0)
    problems.push(`The entry's stylesheet is not loaded: ${entryMissing.join(", ")}`);

  const unknown = shown.filter((key) => !screens.includes(key));
  if (unknown.length > 0) throw new Error(`Not a screen of this build: ${unknown.join(", ")}`);
  const missing = [...cssOf(manifest, shown)].filter((file) => !loaded.has(file));
  if (missing.length > 0)
    problems.push(`A shown screen's stylesheet is not loaded: ${missing.join(", ")}`);
  // What the page may load besides: the entry, the shown screens and every lazy root that is no screen (the route
  // table, the deferred shell, the map layer). Rollup's `_` common chunks count only through a root that imports them.
  const allowed = cssOf(manifest, [
    ...[...manifest.keys()].filter((key) => !key.startsWith("_") && !screens.includes(key)),
    ...shown,
  ]);
  const elsewhere = [
    ...cssOf(
      manifest,
      screens.filter((key) => !shown.includes(key)),
    ),
  ].filter((file) => !allowed.has(file) && loaded.has(file));
  if (elsewhere.length > 0)
    problems.push(
      `A stylesheet of a screen not shown is loaded: ${elsewhere.toSorted().join(", ")}`,
    );
  return problems;
}

/** The Nearby screen's manifest key: the screen at `/`. */
export const NEARBY_SCREEN = "src/features/nearby/Nearby.tsx";
