/**
 * The 404 pages. Cloudflare answers a path that matches no file with the nearest `404.html`:
 *
 * - `404.html` is the 404 page. Its script and stylesheet are a build of their own, so the app's bundle does not grow.
 * - `station/404.html` and `fare/404.html` are copies of the prerendered route pages, because the app itself answers
 *   an unknown station or fare end.
 */

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { build } from "vite";

import { BROWSER_TARGETS } from "./browser-targets.ts";

/** The page's template and entry, under `apps/web`. */
export const NOT_FOUND_TEMPLATE = "src/not-found/not-found.html";
export const NOT_FOUND_ENTRY = "src/not-found/not-found.ts";
/** The 404 page, and the copies of the route pages for the subtrees the app answers itself (copy, source, route). */
export const NOT_FOUND_PAGE = "404.html";
export const APP_NOT_FOUND_PAGES = [
  ["station/404.html", "station.html", "/station"],
  ["fare/404.html", "fare.html", "/fare"],
] as const;

const HEAD = "<!-- not-found:head -->";
const SCRIPT = "<!-- not-found:script -->";

/** One file of the page's own build: its name under the client output and its bytes. */
export interface BuiltFile {
  readonly fileName: string;
  readonly source: string | Uint8Array;
}

/** The page's own build: its script, its stylesheets, the font it preloads, and every file to write. */
export interface NotFoundAssets {
  readonly script: string;
  readonly styles: readonly string[];
  readonly font: string;
  readonly files: readonly BuiltFile[];
}

/**
 * The 404 page from its template and its build. Throws on a missing placeholder and on an inline script or style,
 * which the CSP blocks.
 */
export function notFoundPage(template: string, assets: NotFoundAssets): string {
  if (template.split(HEAD).length !== 2 || template.split(SCRIPT).length !== 2)
    throw new Error("The 404 template has no single head and script placeholder");
  if (/<script\b(?![^>]*\ssrc=)/iu.test(template))
    throw new Error("The 404 template holds an inline script");
  if (/<style\b/iu.test(template) || /\sstyle=/iu.test(template))
    throw new Error("The 404 template holds an inline style");
  const head = [
    `<link rel="preload" href="/${assets.font}" as="font" type="font/woff2" crossorigin>`,
    ...assets.styles.map((file) => `<link rel="stylesheet" href="/${file}">`),
  ].join("\n    ");
  return template
    .replace(HEAD, () => head)
    .replace(SCRIPT, () => `<script src="/${assets.script}"></script>`);
}

/** Builds the 404 page's own files: one classic script, one stylesheet and the Latin font. Throws on any other shape. */
export async function buildNotFoundAssets(root: string): Promise<NotFoundAssets> {
  const result = await build({
    configFile: false,
    root,
    logLevel: "silent",
    publicDir: false,
    build: {
      write: false,
      target: BROWSER_TARGETS,
      modulePreload: false,
      assetsInlineLimit: 0,
      // One stylesheet file: split per chunk, an IIFE script would inject it from JavaScript instead.
      cssCodeSplit: false,
      rolldownOptions: {
        input: join(root, NOT_FOUND_ENTRY),
        output: {
          format: "iife",
          entryFileNames: "assets/not-found-[hash].js",
          // The font keeps the app's name for the same bytes; the stylesheet is named for the page.
          assetFileNames: ({ names }) =>
            names.some((name) => name.endsWith(".css"))
              ? "assets/not-found-[hash][extname]"
              : "assets/[name]-[hash][extname]",
        },
      },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((item) =>
    "output" in item ? item.output : [],
  );
  const chunks = outputs.filter((item) => item.type === "chunk");
  const assets: BuiltFile[] = outputs.flatMap((item) =>
    item.type === "asset" ? [{ fileName: item.fileName, source: item.source }] : [],
  );
  const styles = assets.filter(({ fileName }) => fileName.endsWith(".css"));
  const fonts = assets.filter(({ fileName }) => fileName.endsWith(".woff2"));
  const [chunk] = chunks;
  const [font] = fonts;
  if (chunks.length !== 1 || chunk === undefined || styles.length !== 1 || font === undefined)
    throw new Error("The 404 page build has no single script, stylesheet and font");
  if (fonts.length !== 1 || assets.length !== 2)
    throw new Error("The 404 page build emitted a file it should not");
  return {
    script: chunk.fileName,
    styles: styles.map(({ fileName }) => fileName),
    font: font.fileName,
    files: [{ fileName: chunk.fileName, source: chunk.code }, ...assets],
  };
}

/** A bundle item as far as this plugin reads it. */
interface Item {
  readonly type: string;
  readonly source?: string | Uint8Array;
}

interface Emitter {
  emitFile(file: { type: "asset"; fileName: string; source: string | Uint8Array }): string;
}

const sameBytes = (a: string | Uint8Array, b: string | Uint8Array): boolean =>
  Buffer.from(a).equals(Buffer.from(b));

/** The Vite plugin, client build only. It runs after the prerender, whose route pages it copies. */
export function notFoundPagePlugin(
  assets: (root: string) => Promise<NotFoundAssets> = buildNotFoundAssets,
) {
  let root = "";
  return {
    name: "metro-not-found-page",
    apply: "build" as const,
    applyToEnvironment: (environment: { readonly name: string }) => environment.name === "client",
    configResolved(config: { readonly root: string }) {
      root = config.root;
    },
    generateBundle: {
      order: "post" as const,
      async handler(this: Emitter, _options: unknown, bundle: Record<string, Item>) {
        const copies = APP_NOT_FOUND_PAGES.map(([fileName, from, route]) => {
          const page = bundle[from]?.source;
          if (typeof page !== "string") throw new Error(`not-found: the bundle has no ${from}`);
          if (!page.includes(`<div id="root" data-page="${route}">`))
            throw new Error(`not-found: ${from} is not prerendered`);
          return { fileName, source: page };
        });
        const built = await assets(root);
        const template = await readFile(join(root, NOT_FOUND_TEMPLATE), "utf8");
        for (const { fileName, source } of built.files) {
          const existing = bundle[fileName]?.source;
          if (existing === undefined) this.emitFile({ type: "asset", fileName, source });
          else if (!sameBytes(existing, source))
            throw new Error(`not-found: ${fileName} differs from the app's file of that name`);
        }
        this.emitFile({
          type: "asset",
          fileName: NOT_FOUND_PAGE,
          source: notFoundPage(template, built),
        });
        for (const { fileName, source } of copies)
          this.emitFile({ type: "asset", fileName, source });
      },
    },
  };
}
