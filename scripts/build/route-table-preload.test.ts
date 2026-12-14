import { routeTablePreloadPlugin, routeTablePreloads } from "./route-table-preload.ts";

const chunk = (fileName: string, facadeModuleId: string | null, imports: string[] = []) => ({
  type: "chunk" as const,
  fileName,
  facadeModuleId,
  imports,
});

/** An entry importing a shared chunk; a lazy route table importing that shared chunk and an icon chunk. */
const BUNDLE = {
  "assets/index.js": chunk("assets/index.js", "/app/index.html", ["assets/shared.js"]),
  "assets/shared.js": chunk("assets/shared.js", null),
  "assets/routes.js": chunk("assets/routes.js", "D:\\app\\src\\routes.tsx", [
    "assets/icon.js",
    "assets/shared.js",
  ]),
  "assets/icon.js": chunk("assets/icon.js", null, ["assets/shared.js"]),
  "assets/index.css": { type: "asset" as const },
};

test("planning#207 the route table and its static imports are preloaded, minus what the entry already loads", () => {
  const files = routeTablePreloads(BUNDLE, "assets/index.js");
  files.sort((a, b) => a.localeCompare(b));
  expect(files).toEqual(["assets/icon.js", "assets/routes.js"]);
  // A POSIX path names the table too.
  const posix = { ...BUNDLE, "assets/routes.js": chunk("assets/routes.js", "/app/src/routes.tsx") };
  expect(routeTablePreloads(posix, "assets/index.js")).toEqual(["assets/routes.js"]);
});

test("planning#207 a build without the route table chunk, or with a lookalike, fails", () => {
  for (const facade of [
    "/app/src/routes.ts",
    "/app/src/routes.tsx.map",
    "/app/src/xroutes.tsx",
    null,
  ]) {
    const bundle = { ...BUNDLE, "assets/routes.js": chunk("assets/routes.js", facade) };
    expect(() => routeTablePreloads(bundle, "assets/index.js"), String(facade)).toThrow(
      "The build has no route table chunk (src/routes.tsx)",
    );
  }
});

test("planning#207 an import the bundle lacks fails", () => {
  const dangling = {
    ...BUNDLE,
    "assets/routes.js": chunk("assets/routes.js", "/app/src/routes.tsx", ["assets/gone.js"]),
  };
  expect(() => routeTablePreloads(dangling, "assets/index.js")).toThrow(
    "The bundle has no chunk assets/gone.js",
  );
});

test("planning#207 the plugin links each file as a module preload in the built HTML, and nothing in dev", () => {
  const plugin = routeTablePreloadPlugin();
  expect(plugin.name).toBe("metro-route-table-preload");
  expect(plugin.apply).toBe("build");
  expect(plugin.transformIndexHtml.order).toBe("post");
  const tags = plugin.transformIndexHtml.handler("<html></html>", {
    bundle: BUNDLE,
    chunk: { fileName: "assets/index.js" },
  });
  tags.sort((a, b) => a.attrs.href.localeCompare(b.attrs.href));
  expect(tags).toEqual([
    {
      tag: "link",
      attrs: { rel: "modulepreload", crossorigin: true, href: "/assets/icon.js" },
      injectTo: "head",
    },
    {
      tag: "link",
      attrs: { rel: "modulepreload", crossorigin: true, href: "/assets/routes.js" },
      injectTo: "head",
    },
  ]);
  expect(plugin.transformIndexHtml.handler("<html></html>", {})).toEqual([]);
});
