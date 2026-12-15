import { join } from "node:path";

import { prerenderPages, prerenderPlugin, renderInNode, type Prerendered } from "./prerender.ts";

const SHELL =
  '<html><head><link rel="stylesheet" crossorigin href="/assets/index-a.css">' +
  '<link rel="modulepreload" crossorigin href="/assets/Nearby-b.js">' +
  '<link rel="preload" as="style" crossorigin href="/assets/home-c.css">' +
  '<link rel="preload" as="style" crossorigin href="/assets/Nearby-d.css">' +
  '<link rel="preload" href="/font.woff2" as="font" type="font/woff2" crossorigin></head>' +
  '<body><div id="root"></div></body></html>';
const MARKUP = '<div class="app"><main><h1>Nearest Metro station</h1></main></div>';
const RENDERED: Prerendered = { html: MARKUP, paths: ["/fare", "/line"] };

describe("planning#244 prerenderPages", () => {
  test("fills #root, links the preloaded stylesheets in order, and gives every other route the unrendered page", () => {
    const { index, pages } = prerenderPages(SHELL, RENDERED);
    expect(index).toContain(`<div id="root">${MARKUP}</div>`);
    expect(index).toContain(
      '<link rel="stylesheet" crossorigin href="/assets/home-c.css"><link rel="stylesheet" crossorigin href="/assets/Nearby-d.css">',
    );
    expect(index).not.toContain('as="style"');
    // The font preload and the module preloads stay as they are.
    expect(index).toContain('as="font"');
    expect(index).toContain('<link rel="modulepreload" crossorigin href="/assets/Nearby-b.js">');
    expect([...pages.keys()]).toEqual(["fare.html", "line.html"]);
    expect(pages.get("fare.html")).toBe(SHELL);
  });

  test.each([
    ["a Suspense boundary", `${MARKUP}<!--$--><p>x</p><!--/$-->`, "Suspense boundary"],
    ["a client-rendered boundary", `${MARKUP}<!--$!--><!--/$-->`, "Suspense boundary"],
    ["a script", `${MARKUP}<script>x()</script>`, "script"],
    ["a style element", `${MARKUP}<style>p{color:red}</style>`, "style element"],
    ["a style attribute", '<div style="color:red">x</div>', "style attribute"],
    ["nothing", "", "drew nothing"],
  ])("refuses markup with %s", (_name, html, message) => {
    expect(() => prerenderPages(SHELL, { html, paths: [] })).toThrow(message);
  });

  test("refuses a page with no single empty root, no stylesheet preload, or a route path that is not one segment", () => {
    expect(() => prerenderPages(SHELL.replace('<div id="root"></div>', ""), RENDERED)).toThrow(
      "no single empty #root",
    );
    expect(() => prerenderPages(`${SHELL}<div id="root"></div>`, RENDERED)).toThrow(
      "no single empty #root",
    );
    expect(() => prerenderPages(SHELL.replaceAll('as="style"', 'as="script"'), RENDERED)).toThrow(
      "no home screen stylesheet",
    );
    for (const path of ["/a/b", "fare", "/Fare", "/../x"])
      expect(() => prerenderPages(SHELL, { html: MARKUP, paths: [path] })).toThrow(path);
  });
});

describe("planning#244 prerenderPlugin", () => {
  test("transforms index.html with the render it is given, then emits the route pages; never the other way round", async () => {
    const roots: string[] = [];
    const plugin = prerenderPlugin(async (root) => {
      roots.push(root);
      return RENDERED;
    });
    const emitted: { fileName: string; source: string }[] = [];
    const emitter = {
      emitFile: (file: { type: "asset"; fileName: string; source: string }) => {
        emitted.push(file);
        return file.fileName;
      },
    };
    expect(() => {
      plugin.generateBundle.handler.call(emitter);
    }).toThrow("index.html was not transformed first");
    plugin.configResolved({ root: "/app" });
    expect(await plugin.transformIndexHtml.handler(SHELL)).toContain(MARKUP);
    plugin.generateBundle.handler.call(emitter);
    expect(roots).toEqual(["/app"]);
    expect(emitted.map(({ fileName }) => fileName)).toEqual(["fare.html", "line.html"]);
    expect(plugin.applyToEnvironment({ name: "client" })).toBe(true);
    expect(plugin.applyToEnvironment({ name: "metro_scaffold" })).toBe(false);
  });
});

// The real prerender: a server build of `apps/web/src/prerender.tsx`, run in a process of its own on a happy-dom document
// at `/`, so this test never loads the built bundle or the document's globals.
test("planning#244 renderInNode draws the home screen at / without a Suspense boundary, lists the other routes and leaves this process's globals alone", async () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "document");
  const { html, paths } = await renderInNode(join(import.meta.dir, "..", "..", "apps", "web"));
  expect(html).toContain('<h1 class="screen-title">Nearest Metro station</h1>');
  expect(html).toContain('class="consent"');
  expect(html).not.toContain("<!--$");
  expect(paths).toEqual(["/fare", "/line", "/settings", "/station"]);
  expect(Object.getOwnPropertyDescriptor(globalThis, "document")).toEqual(before);
}, 60_000);
