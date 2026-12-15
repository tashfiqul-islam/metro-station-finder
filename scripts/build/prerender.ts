/**
 * planning#244 (ADR-0037): the built `index.html` carries the first screen of `/` as HTML, so a slow phone paints it as
 * soon as the HTML and its stylesheets arrive, instead of after the entry, the route table and the home screen have
 * downloaded and run. `main.tsx` then hydrates that markup (`hydrateRoot`), so the painted nodes stay and the first
 * paint stays the LCP.
 *
 * - The prerender renders `apps/web/src/prerender.tsx` at build time: a separate server build of the same source, run
 *   in a process of its own on a happy-dom document at `/` (`prerender-run.ts`), through `react-dom/server`.
 * - `index.html` serves `/` and every unknown path (the SPA fallback), where the route table draws the home screen
 *   too. Every other route gets `<path>.html`, the same page without the markup: Cloudflare serves `/fare` from
 *   `fare.html` (`html_handling` "auto-trailing-slash", the default), so a deep link never paints the home screen.
 * - The home screen's stylesheets, preloaded since ADR-0036, are linked as stylesheets in `index.html` only, so the
 *   markup paints styled. They count in the "Home screen preload" bucket as before (`scripts/gates/bundle-budget.ts`).
 */

import { execFile } from "node:child_process";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import react from "@vitejs/plugin-react";
import { build } from "vite";

const run = promisify(execFile);

/** What `apps/web/src/prerender.tsx` returns. */
export interface Prerendered {
  readonly html: string;
  readonly paths: readonly string[];
}

export interface Pages {
  /** `index.html` with the markup in `#root` and the home screen's stylesheets linked. */
  readonly index: string;
  /** Every other route's page, by file name (`fare.html`): the unrendered `index.html`. */
  readonly pages: ReadonlyMap<string, string>;
}

const EMPTY_ROOT = '<div id="root"></div>';
const STYLE_PRELOAD = /<link rel="preload" as="style" crossorigin href="(\/assets\/[^"]+\.css)">/gu;
const ROUTE_PATH = /^\/[a-z][a-z0-9-]*$/u;

/**
 * The pages to write, from the built `index.html` and the prerender. Throws when the markup holds anything the page
 * must not: a Suspense boundary (React would replace it and report a recoverable error), a script (CSP), a `<style>`
 * element or a `style` attribute (CSP, ADR-0021), or when the page has no empty root, no home screen stylesheet, or a route path that is not one
 * lowercase segment.
 */
export function prerenderPages(shell: string, { html, paths }: Prerendered): Pages {
  if (shell.split(EMPTY_ROOT).length !== 2) throw new Error("index.html has no single empty #root");
  if (html === "") throw new Error("The prerender drew nothing");
  if (html.includes("<!--$")) throw new Error("The prerender holds a Suspense boundary");
  if (/<script\b/iu.test(html)) throw new Error("The prerender holds a script");
  if (/<style\b/iu.test(html)) throw new Error("The prerender holds a style element");
  if (/\sstyle=/iu.test(html)) throw new Error("The prerender holds a style attribute");
  const linked = shell.replaceAll(STYLE_PRELOAD, '<link rel="stylesheet" crossorigin href="$1">');
  if (linked === shell) throw new Error("index.html preloads no home screen stylesheet");
  const pages = new Map<string, string>();
  for (const path of paths) {
    if (!ROUTE_PATH.test(path)) throw new Error(`Not a one-segment route path: ${path}`);
    pages.set(`${path.slice(1)}.html`, shell);
  }
  return { index: linked.replace(EMPTY_ROOT, `<div id="root">${html}</div>`), pages };
}

/** The longest the prerender's own process may run before the build fails. */
const RUN_TIMEOUT_MS = 60_000;

/**
 * Builds `src/prerender.tsx` for Node, every dependency bundled, into a scratch folder of `dist/` (removed afterwards),
 * and runs it in a process of its own (`prerender-run.ts`) on a happy-dom document at `/`.
 */
export async function renderInNode(root: string): Promise<Prerendered> {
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
    const { stdout } = await run(
      process.execPath,
      [join(import.meta.dirname, "prerender-run.ts"), join(outDir, "prerender.js")],
      { cwd: root, timeout: RUN_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 },
    );
    const result: unknown = JSON.parse(stdout);
    if (!isPrerendered(result)) throw new Error("The prerender returned an unexpected shape");
    return result;
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
}

function isPrerendered(value: unknown): value is Prerendered {
  if (typeof value !== "object" || value === null) return false;
  const html: unknown = Reflect.get(value, "html");
  const paths: unknown = Reflect.get(value, "paths");
  return (
    typeof html === "string" &&
    Array.isArray(paths) &&
    paths.every((path: unknown) => typeof path === "string")
  );
}

interface Emitter {
  emitFile(file: { type: "asset"; fileName: string; source: string }): string;
}

/**
 * The Vite plugin, client build only. `transformIndexHtml` (after every other post hook, so the preload links are in)
 * prerenders and returns `index.html`; `generateBundle` then writes the route pages from the page it was given.
 * `render` is injectable for tests.
 */
export function prerenderPlugin(render: (root: string) => Promise<Prerendered> = renderInNode) {
  let pages: ReadonlyMap<string, string> | null = null;
  let root = "";
  return {
    name: "metro-prerender",
    apply: "build" as const,
    applyToEnvironment: (environment: { readonly name: string }) => environment.name === "client",
    configResolved(config: { readonly root: string }) {
      root = config.root;
    },
    transformIndexHtml: {
      order: "post" as const,
      handler: async (html: string) => {
        const built = prerenderPages(html, await render(root));
        pages = built.pages;
        return built.index;
      },
    },
    generateBundle: {
      order: "post" as const,
      handler(this: Emitter) {
        if (pages === null) throw new Error("prerender: index.html was not transformed first");
        for (const [fileName, source] of pages) this.emitFile({ type: "asset", fileName, source });
      },
    },
  };
}
