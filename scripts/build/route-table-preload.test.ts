import { routeTablePreloads, screenOf } from "./route-table-preload.ts";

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
  "assets/maps.js": chunk("assets/maps.js", "D:\\app\\src\\adapters\\maps\\index.ts", [
    "assets/icon.js",
  ]),
  "assets/index.css": { type: "asset" as const },
};

const sorted = (files: readonly string[]) => {
  const copy = [...files];
  copy.sort((a, b) => a.localeCompare(b));
  return copy;
};

test("planning#207 planning#244 the route table, the home screen, their static imports and stylesheets are preloaded, minus what the entry loads", () => {
  const { modules, styles } = routeTablePreloads(BUNDLE, "assets/index.js");
  expect(sorted(modules)).toEqual([
    "assets/format.js",
    "assets/icon.js",
    "assets/maps.js",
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
    "assets/icon.js",
    "assets/maps.js",
    "assets/nearby.js",
    "assets/routes.js",
  ]);
});

test.each([
  [
    "planning#207",
    "assets/routes.js",
    "The build has no route table (src/routes.tsx) chunk",
    ["/app/src/routes.ts", "/app/src/routes.tsx.map", "/app/src/xroutes.tsx", null],
  ],
  [
    "planning#244",
    "assets/nearby.js",
    "The build has no screen of / chunk",
    ["/app/src/features/nearby/Nearby.ts", "/app/src/features/near/Nearby.tsx", null],
  ],
  [
    "planning#376",
    "assets/maps.js",
    "The build has no Maps adapter chunk",
    ["/app/src/adapters/maps/index.tsx", "/app/src/adapters/index.ts", null],
  ],
] as const)(
  "%s a build without %s's module, or with a lookalike, fails",
  (_ticket, file, message, facades) => {
    for (const facade of facades) {
      const bundle = { ...BUNDLE, [file]: chunk(file, facade) };
      expect(() => routeTablePreloads(bundle, "assets/index.js"), String(facade)).toThrow(message);
    }
  },
);

test("planning#207 an import the bundle lacks fails", () => {
  const dangling = {
    ...BUNDLE,
    "assets/routes.js": chunk("assets/routes.js", "/app/src/routes.tsx", ["assets/gone.js"]),
  };
  expect(() => routeTablePreloads(dangling, "assets/index.js")).toThrow(
    "The bundle has no chunk assets/gone.js",
  );
});

test("planning#300 a route page preloads the route table and its own screen only, and a route with no screen module fails", () => {
  const fare = {
    ...BUNDLE,
    "assets/fare.js": chunk(
      "assets/fare.js",
      "D:\\app\\src\\features\\fare\\FareScreen.tsx",
      ["assets/icon.js"],
      ["assets/fare.css"],
    ),
  };
  const { modules, styles } = routeTablePreloads(fare, "assets/index.js", "/fare");
  expect(sorted(modules)).toEqual(["assets/fare.js", "assets/icon.js", "assets/routes.js"]);
  expect(styles).toEqual(["assets/fare.css"]);
  expect(() => routeTablePreloads(BUNDLE, "assets/index.js", "/line")).toThrow(
    "The build has no screen of /line chunk",
  );
  for (const path of [
    "/new",
    "/toString",
    "fare",
    "/new/farmgate",
    "/station/farmgate/x",
    "/new/a/b",
    "/fare/a/b/c",
  ])
    expect(() => screenOf(path)).toThrow(`No screen module for route ${path}`);
  // planning#305: a station's page is its route's screen.
  expect(screenOf("/station/farmgate")).toBe(screenOf("/station"));
  // planning#306: so is a fare pair's page.
  expect(screenOf("/fare/farmgate/agargaon")).toBe(screenOf("/fare"));
});
