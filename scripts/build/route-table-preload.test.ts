import { routeTablePreloadPlugin, routeTablePreloads } from "./route-table-preload.ts";

const chunk = (
  fileName: string,
  facadeModuleId: string | null,
  imports: string[] = [],
  css: string[] = [],
) => ({
  type: "chunk" as const,
  fileName,
  facadeModuleId,
  imports,
  viteMetadata: { importedCss: new Set(css) },
});

/**
 * An entry importing a shared chunk; a lazy route table importing that shared chunk and an icon chunk; the home screen
 * importing the icon and a format chunk, with stylesheets of its own and one the entry already links.
 */
const BUNDLE = {
  "assets/index.js": chunk(
    "assets/index.js",
    "/app/index.html",
    ["assets/shared.js"],
    ["assets/index.css"],
  ),
  "assets/shared.js": chunk("assets/shared.js", null),
  "assets/routes.js": chunk("assets/routes.js", "D:\\app\\src\\routes.tsx", [
    "assets/icon.js",
    "assets/shared.js",
  ]),
  "assets/icon.js": chunk("assets/icon.js", null, ["assets/shared.js"]),
  "assets/nearby.js": chunk(
    "assets/nearby.js",
    "D:\\app\\src\\features\\nearby\\Nearby.tsx",
    ["assets/icon.js", "assets/format.js"],
    ["assets/nearby.css", "assets/index.css"],
  ),
  "assets/format.js": chunk("assets/format.js", null, [], ["assets/format.css"]),
  "assets/index.css": { type: "asset" as const },
};

const sorted = (files: readonly string[]) => {
  const copy = [...files];
  copy.sort((a, b) => a.localeCompare(b));
  return copy;
};

/** A link tag as the plugin writes it: a module preload, or a style preload for `style`. */
const link = (rel: string, href: string) => ({
  tag: "link",
  attrs:
    rel === "style"
      ? { rel: "preload", as: "style", crossorigin: true, href }
      : { rel, crossorigin: true, href },
  injectTo: "head" as const,
});

test("planning#207 planning#244 the route table, the home screen, their static imports and stylesheets are preloaded, minus what the entry loads", () => {
  const { modules, styles } = routeTablePreloads(BUNDLE, "assets/index.js");
  expect(sorted(modules)).toEqual([
    "assets/format.js",
    "assets/icon.js",
    "assets/nearby.js",
    "assets/routes.js",
  ]);
  expect(sorted(styles)).toEqual(["assets/format.css", "assets/nearby.css"]);
  // planning#244: in the order Vite's preload helper links them for the screen's import, a static import's stylesheet
  // before the chunk's own, because the prerendered `/` links them as stylesheets and the cascade must not change.
  expect(styles).toEqual(["assets/format.css", "assets/nearby.css"]);
  const reversed = {
    ...BUNDLE,
    "assets/nearby.js": chunk(
      "assets/nearby.js",
      "D:\\app\\src\\features\\nearby\\Nearby.tsx",
      ["assets/format.js", "assets/icon.js"],
      ["assets/nearby.css"],
    ),
    "assets/format.js": chunk("assets/format.js", null, ["assets/icon.js"], ["assets/format.css"]),
    "assets/icon.js": chunk("assets/icon.js", null, [], ["assets/icon.css"]),
  };
  expect(routeTablePreloads(reversed, "assets/index.js").styles).toEqual([
    "assets/icon.css",
    "assets/format.css",
    "assets/nearby.css",
  ]);
  // POSIX paths name the table and the home screen too.
  const posix = {
    ...BUNDLE,
    "assets/routes.js": chunk("assets/routes.js", "/app/src/routes.tsx"),
    "assets/nearby.js": chunk("assets/nearby.js", "/app/src/features/nearby/Nearby.tsx"),
  };
  expect(sorted(routeTablePreloads(posix, "assets/index.js").modules)).toEqual([
    "assets/nearby.js",
    "assets/routes.js",
  ]);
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
      "The build has no route table (src/routes.tsx) chunk",
    );
  }
});

test("planning#244 a build without the home screen chunk, or with a lookalike, fails", () => {
  for (const facade of [
    "/app/src/features/nearby/Nearby.ts",
    "/app/src/features/near/Nearby.tsx",
    null,
  ]) {
    const bundle = { ...BUNDLE, "assets/nearby.js": chunk("assets/nearby.js", facade) };
    expect(() => routeTablePreloads(bundle, "assets/index.js"), String(facade)).toThrow(
      "The build has no home screen (src/features/nearby/Nearby.tsx) chunk",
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

test("planning#207 planning#244 the plugin links chunks as module preloads and stylesheets as style preloads, and nothing in dev", () => {
  const plugin = routeTablePreloadPlugin();
  expect(plugin.name).toBe("metro-route-table-preload");
  expect(plugin.apply).toBe("build");
  expect(plugin.transformIndexHtml.order).toBe("post");
  const tags = plugin.transformIndexHtml.handler("<html></html>", {
    bundle: BUNDLE,
    chunk: { fileName: "assets/index.js" },
  });
  tags.sort((a, b) => String(a.attrs["href"]).localeCompare(String(b.attrs["href"])));
  expect(tags).toEqual([
    link("style", "/assets/format.css"),
    link("modulepreload", "/assets/format.js"),
    link("modulepreload", "/assets/icon.js"),
    link("style", "/assets/nearby.css"),
    link("modulepreload", "/assets/nearby.js"),
    link("modulepreload", "/assets/routes.js"),
  ]);
  expect(plugin.transformIndexHtml.handler("<html></html>", {})).toEqual([]);
});
