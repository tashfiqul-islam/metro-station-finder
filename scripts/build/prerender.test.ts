import { join } from "node:path";

import { baselineDataset } from "../../packages/core/src/stations/dataset.ts";
import {
  pagesOf,
  missingFarePages,
  missingStationPages,
  pageFile,
  pageProblems,
  prerenderPlugin,
  renderInNode,
  routePage,
  runTimeoutMs,
  sitemap,
  type RenderedPage,
} from "./prerender.ts";

const SHELL =
  '<html><head><link rel="canonical" href="https://example.test/" />' +
  '<meta property="og:url" content="https://example.test/" />' +
  '<link rel="preload" href="/assets/font.woff2" as="font" type="font/woff2" crossorigin />' +
  "<title>Nearest Metro station</title>" +
  '<meta\n      name="description"\n      content="Home text."\n    />' +
  '<meta property="og:title" content="Metro Station Finder" />' +
  '<meta property="og:description" content="Home text." />' +
  '<meta name="twitter:description" content="Home text." />' +
  '<link rel="stylesheet" crossorigin href="/assets/index-a.css">' +
  '</head><body><div id="root"></div></body></html>';
const MARKUP = '<div class="app"><main><h1>Route and fare</h1></main></div>';
const FARE: RenderedPage = {
  path: "/fare",
  title: "Route and fare",
  description: "Fare text.",
  html: MARKUP,
};
const PRELOADS = {
  modules: ["assets/routes-r.js", "assets/FareScreen-f.js"],
  styles: ["assets/shared-s.css", "assets/FareScreen-g.css"],
};

const fails = (shell: string, message: string) =>
  expect(() => routePage(shell, FARE, PRELOADS)).toThrow(message);

describe("planning#244 planning#300 routePage", () => {
  test("fills #root, links the route's chunks and stylesheets in order, and gives the page its own title and URL", () => {
    const page = routePage(SHELL, FARE, PRELOADS);
    // The root names the URL its markup is for, so `main.tsx` hydrates only there (planning#305).
    expect(page).toContain(`<div id="root" data-page="/fare">${MARKUP}</div>`);
    expect(page).toContain("<title>Route and fare</title>");
    expect(page).not.toContain("Nearest Metro station");
    expect(page).toContain('<link rel="canonical" href="https://example.test/fare" />');
    expect(page).toContain('<meta property="og:url" content="https://example.test/fare" />');
    expect(page).toContain(
      '<link rel="modulepreload" crossorigin href="/assets/routes-r.js">\n' +
        '    <link rel="modulepreload" crossorigin href="/assets/FareScreen-f.js">\n' +
        '    <link rel="stylesheet" crossorigin href="/assets/shared-s.css">\n' +
        '    <link rel="stylesheet" crossorigin href="/assets/FareScreen-g.css">\n  </head>',
    );
    // The font preload stays as it is.
    expect(page).toContain('href="/assets/font.woff2" as="font"');
  });

  test("planning#348 m4 writes the page's description into the three description tags and its title into og:title", () => {
    const page = routePage(SHELL, { ...FARE, description: 'Fares <b> & "c"' }, PRELOADS);
    expect(page).not.toContain("Home text.");
    expect(page).toContain(
      'name="description"\n      content="Fares &lt;b&gt; &amp; &quot;c&quot;"',
    );
    expect(page).toContain(
      '<meta property="og:description" content="Fares &lt;b&gt; &amp; &quot;c&quot;" />',
    );
    expect(page).toContain(
      '<meta name="twitter:description" content="Fares &lt;b&gt; &amp; &quot;c&quot;" />',
    );
    expect(page).toContain('<meta property="og:title" content="Route and fare" />');
    fails(SHELL.replace(/<meta name="twitter:description"[^>]*>/u, ""), "no single description");
    fails(SHELL.replace(/<meta property="og:title"[^>]*>/u, ""), "no single og:title");
  });

  test("planning#348 m4 the sitemap lists every page at the site's origin", () => {
    expect(sitemap(["/", "/fare/a/b"], "https://example.test")).toBe(
      '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
        "  <url><loc>https://example.test/</loc></url>\n" +
        "  <url><loc>https://example.test/fare/a/b</loc></url>\n</urlset>\n",
    );
    expect(sitemap(["/"])).toContain("<loc>https://metro-station-finder.com/</loc>");
  });

  test("allows a control that turns the browser's restore off", () => {
    const html = `${MARKUP}<input type="radio" name="a" autoComplete="off" value="b"/>`;
    expect(routePage(SHELL, { ...FARE, html }, PRELOADS)).toContain(html);
  });

  test("keeps the root URL for / and escapes the title", () => {
    const page = routePage(
      SHELL,
      { path: "/", title: 'A <b> & "c"', description: "d", html: MARKUP },
      PRELOADS,
    );
    expect(page).toContain('<link rel="canonical" href="https://example.test/" />');
    expect(page).toContain('<meta property="og:url" content="https://example.test/" />');
    expect(page).toContain("<title>A &lt;b&gt; &amp; &quot;c&quot;</title>");
  });

  test.each([
    ["a Suspense boundary", `${MARKUP}<!--$--><p>x</p><!--/$-->`, "Suspense boundary"],
    ["a client-rendered boundary", `${MARKUP}<!--$!--><!--/$-->`, "Suspense boundary"],
    ["a script", `${MARKUP}<script>x()</script>`, "script"],
    ["a style element", `${MARKUP}<style>p{color:red}</style>`, "style element"],
    ["a style attribute", '<div style="color:red">x</div>', "style attribute"],
    [
      "a restorable radio",
      '<input type="radio" name="a" value="b"/>',
      'without autocomplete="off"',
    ],
    ["a restorable field", "<p><textarea></textarea></p>", 'without autocomplete="off"'],
    ["nothing", "", "drew nothing"],
  ])("refuses markup with %s", (_name, html, message) => {
    expect(() => routePage(SHELL, { ...FARE, html }, PRELOADS)).toThrow(message);
  });

  test("refuses a shell with no single empty root, title or page URL, a screen with no stylesheet, or a bad path", () => {
    fails(SHELL.replace('<div id="root"></div>', ""), "no single empty #root");
    fails(`${SHELL}<div id="root"></div>`, "no single empty #root");
    fails(SHELL.replace(/<title>.*<\/title>/u, ""), "no single <title>");
    fails(
      SHELL.replace('href="https://example.test/"', 'href="https://example.test/x"'),
      "canonical",
    );
    expect(() => routePage(SHELL, FARE, { ...PRELOADS, styles: [] })).toThrow(
      "links no stylesheet",
    );
    for (const path of [
      "/a/b/c",
      "/station/Farmgate",
      "/station/",
      "fare",
      "/Fare",
      "/../x",
      "/fare/a/b/c",
      "/fare/A/b",
      "/fare/a/",
      "/line/a/b",
    ])
      expect(() => routePage(SHELL, { ...FARE, path }, PRELOADS)).toThrow(path);
  });
});

test.each([
  ["planning#305 a station's page", "/station/farmgate", "Farmgate station"],
  ["planning#306 a fare pair's page", "/fare/alder-gate/birch-row", "Route and fare"],
])("%s gets its own URL, title and file under its route's folder", (_name, path, title) => {
  const page = routePage(SHELL, { path, title, description: "d", html: MARKUP }, PRELOADS);
  expect(page).toContain(`<link rel="canonical" href="https://example.test${path}" />`);
  expect(page).toContain(`<meta property="og:url" content="https://example.test${path}" />`);
  expect(page).toContain(`<title>${title}</title>`);
  expect(page).toContain(`<div id="root" data-page="${path}">`);
  expect(pageFile(path)).toBe(`${path.slice(1)}.html`);
});

test("planning#305 planning#306 every station and every ordered pair of two stations without a page is named", () => {
  const stations = [{ id: "alder-gate" }, { id: "birch-row" }];
  const pages = new Map([
    ["/station/alder-gate", ""],
    ["/fare/alder-gate/birch-row", ""],
  ]);
  expect(missingStationPages(pages, stations)).toEqual([
    "station/birch-row.html is missing: every station has a page of its own",
  ]);
  expect(missingFarePages(pages, stations)).toEqual([
    "fare/birch-row/alder-gate.html is missing: every pair of stations has a fare page",
  ]);
  pages.set("/station/birch-row", "").set("/fare/birch-row/alder-gate", "");
  expect([...missingStationPages(pages, stations), ...missingFarePages(pages, stations)]).toEqual(
    [],
  );
});

describe("planning#300 pageProblems", () => {
  const screens = new Map([
    ["/", ["assets/Nearby-n.js", "assets/Nearby-m.css"]],
    ["/fare", ["assets/FareScreen-f.js", "assets/FareScreen-g.css"]],
  ]);
  const good = routePage(SHELL, FARE, PRELOADS);

  test("passes pages that link only their own screen", () => {
    expect(pageProblems(new Map([["/fare", good]]), screens)).toEqual([]);
  });

  test("fails an unresolved asset placeholder in any page", () => {
    const page = good.replace("/assets/font.woff2", "__VITE_ASSET__abc__");
    expect(pageProblems(new Map([["/fare", page]]), screens)).toEqual([
      "fare.html holds an unresolved asset placeholder (__VITE_ASSET__)",
    ]);
    expect(pageProblems(new Map([["/", page]]), screens)[0]).toContain("index.html");
  });

  test("fails a page that preloads or links another route's screen chunk or stylesheet", () => {
    const page = routePage(SHELL, FARE, {
      modules: [...PRELOADS.modules, "assets/Nearby-n.js"],
      styles: [...PRELOADS.styles, "assets/Nearby-m.css"],
    });
    expect(pageProblems(new Map([["/fare", page]]), screens)).toEqual([
      "fare.html links assets/Nearby-n.js, a file of the screen of /",
      "fare.html links assets/Nearby-m.css, a file of the screen of /",
    ]);
  });
});

const chunk = (
  fileName: string,
  facadeModuleId: string | null,
  imports: string[],
  css: string[],
  isEntry = false,
) => ({
  type: "chunk" as const,
  fileName,
  facadeModuleId,
  imports,
  isEntry,
  viteMetadata: { importedCss: new Set(css) },
});

/** The message a promise rejects with; fails the test when it resolves. */
async function failure(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected a rejection");
}

const bundle = () => ({
  "index.html": { type: "asset" as const, source: SHELL },
  "assets/index.js": chunk("assets/index.js", "/app/index.html", [], ["assets/index-a.css"], true),
  "assets/routes.js": chunk("assets/routes.js", "/app/src/routes.tsx", [], []),
  "assets/nearby.js": chunk(
    "assets/nearby.js",
    "/app/src/features/nearby/Nearby.tsx",
    [],
    ["assets/nearby.css"],
  ),
  "assets/maps.js": chunk("assets/maps.js", "/app/src/adapters/maps/index.ts", [], []),
  "assets/fare.js": chunk(
    "assets/fare.js",
    "/app/src/features/fare/FareScreen.tsx",
    [],
    ["assets/fare.css"],
  ),
});

describe("planning#300 prerenderPlugin", () => {
  const HOME: RenderedPage = {
    path: "/",
    title: "Nearest Metro station",
    description: "d",
    html: MARKUP,
  };

  test("writes index.html in place and every other route's page, each with its own screen only", async () => {
    const roots: string[] = [];
    const plugin = prerenderPlugin(async (root) => {
      roots.push(root);
      return [HOME, FARE];
    }, []);
    const emitted: { fileName: string; source: string }[] = [];
    const emitter = {
      emitFile: (file: { type: "asset"; fileName: string; source: string }) => {
        emitted.push(file);
        return file.fileName;
      },
    };
    plugin.configResolved({ root: "/app" });
    const built = bundle();
    await plugin.generateBundle.handler.call(emitter, {}, built);
    expect(roots).toEqual(["/app"]);
    const index = built["index.html"].source;
    expect(index).toContain('href="/assets/nearby.css"');
    expect(index).not.toContain("assets/fare");
    expect(emitted.map(({ fileName }) => fileName)).toEqual(["fare.html", "sitemap.xml"]);
    // planning#348 m4: the sitemap lists every page written.
    const map = emitted[1]?.source ?? "";
    expect(map).toContain("<loc>https://metro-station-finder.com/</loc>");
    expect(map).toContain("<loc>https://metro-station-finder.com/fare</loc>");
    const fare = emitted[0]?.source ?? "";
    expect(fare).toContain('<link rel="modulepreload" crossorigin href="/assets/fare.js">');
    expect(fare).toContain('<link rel="stylesheet" crossorigin href="/assets/fare.css">');
    expect(fare).not.toContain("assets/nearby");
    expect(fare).toContain("<title>Route and fare</title>");
    expect(plugin.applyToEnvironment({ name: "client" })).toBe(true);
    expect(plugin.applyToEnvironment({ name: "metro_station_finder" })).toBe(false);
  });

  test("fails the build on an unresolved asset placeholder, and with no index.html", async () => {
    const plugin = prerenderPlugin(async () => [HOME], []);
    const emitter = { emitFile: () => "" };
    const built = bundle();
    built["index.html"].source = SHELL.replace("/assets/font.woff2", "__VITE_ASSET__x__");
    expect(await failure(plugin.generateBundle.handler.call(emitter, {}, built))).toContain(
      "__VITE_ASSET__",
    );
    const { "index.html": _gone, ...noHtml } = bundle();
    expect(await failure(plugin.generateBundle.handler.call(emitter, {}, noHtml))).toContain(
      "no index.html",
    );
  });

  const run = (stations: { id: string }[]) =>
    failure(
      prerenderPlugin(async () => [HOME], stations).generateBundle.handler.call(
        { emitFile: () => "" },
        {},
        bundle(),
      ),
    );

  test("planning#305 planning#306 fails the build when a station or a pair of stations has no page", async () => {
    expect(await run([{ id: "alder-gate" }])).toContain("station/alder-gate.html is missing");
    expect(await run([{ id: "alder-gate" }, { id: "birch-row" }])).toContain(
      "fare/alder-gate/birch-row.html is missing",
    );
  });
});

test("planning#306 pagesOf reads one process's pages in the order asked, and refuses any other shape", () => {
  const page = { html: "<main></main>", title: "Route and fare", description: "d", paths: [] };
  const out = JSON.stringify([
    { path: "/fare/a/b", page },
    { path: "/fare/b/a", page },
  ]);
  expect(pagesOf(out, ["/fare/a/b", "/fare/b/a"])).toEqual([
    { path: "/fare/a/b", ...page },
    { path: "/fare/b/a", ...page },
  ]);
  expect(() => pagesOf(out, ["/fare/b/a", "/fare/a/b"])).toThrow("in the order asked");
  expect(() => pagesOf(out, ["/fare/a/b"])).toThrow("in the order asked");
  for (const bad of [
    "{}",
    "[1]",
    JSON.stringify([{ path: "/fare/a/b" }]),
    JSON.stringify([{ path: 1, page }]),
    JSON.stringify([{ path: "/fare/a/b", page: { html: "" } }]),
  ])
    expect(() => pagesOf(bad, ["/fare/a/b"]), bad).toThrow("unexpected shape");
});

test("planning#304 a prerender run's timeout grows with the pages it renders", () => {
  expect(runTimeoutMs(1)).toBe(30_200);
  expect(runTimeoutMs(261)).toBe(82_200);
});

/** planning#348 m4: every title names the page, then the brand. */
const branded = (page: string): string => `${page} · Metro Station Finder`;

/** A fare page's end, as the ticket draws it. */
const endName = (name: string): string => `<span class="ticket__end-name">${name}</span>`;

// The real prerender: a server build of `apps/web/src/prerender.tsx`, run in processes of their own on a happy-dom
// document at each page's path (all pages but `/` in one, planning#306), so this test never loads the built bundle or
// the document's globals.
test("planning#244 planning#300 renderInNode draws every route's screen without a Suspense boundary and leaves this process's globals alone", async () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "document");
  const pages = await renderInNode(join(import.meta.dir, "..", "..", "apps", "web"));
  expect(pages.map(({ path, title }) => [path, title])).toEqual([
    ["/", branded("Nearest Metro station")],
    ["/fare", branded("Route and fare")],
    ["/line", branded("Line 6")],
    ["/settings", branded("Settings")],
    ["/station", branded("Station")],
    ["/terms", branded("Terms and privacy")],
    // planning#305: every station's own page, titled with its name.
    ...baselineDataset.stations.map(({ id, name }) => [
      `/station/${id}`,
      branded(`${name} station`),
    ]),
    // planning#306, planning#348 m4: every ordered pair's fare page, titled with the pair.
    ...baselineDataset.stations.flatMap((from) =>
      baselineDataset.stations
        .filter((to) => to !== from)
        .map((to) => [`/fare/${from.id}/${to.id}`, branded(`${from.name} to ${to.name} fare`)]),
    ),
  ]);
  // planning#348 m4: each kind of page has a description of its own; a pair's names the pair and its fare.
  const described = new Map(pages.map(({ path, description }) => [path, description]));
  expect(
    new Set(
      ["/", "/fare", "/line", "/settings", "/station", "/terms"].map((path) => described.get(path)),
    ).size,
  ).toBe(6);
  expect(described.get("/station/farmgate")).toContain("Farmgate station");
  expect(described.get("/fare/uttara-north/motijheel")).toContain(
    "from Uttara North to Motijheel is 100 taka",
  );
  for (const { path, html } of pages) {
    expect(html, path).toMatch(/<h1 class="[a-z_-]+"( id="[^"]+")?>/u);
    expect(html, path).not.toContain("<!--$");
  }
  expect(pages[0]?.html).toContain('class="consent"');
  // planning#304: every page shows its own station or pair, so no page leaks another's markup in the one process.
  const html = new Map(pages.map(({ path, html: page }) => [path, page]));
  for (const { id, name } of baselineDataset.stations)
    expect(html.get(`/station/${id}`), id).toContain(`<h1 class="detail-head__name">${name}</h1>`);
  for (const from of baselineDataset.stations) {
    for (const to of baselineDataset.stations.filter((station) => station !== from)) {
      const pair = html.get(`/fare/${from.id}/${to.id}`) ?? "";
      const [start, end] = [pair.indexOf(endName(from.name)), pair.indexOf(endName(to.name))];
      expect(start, `${from.id} to ${to.id}`).toBeGreaterThan(-1);
      expect(end, `${from.id} to ${to.id}`).toBeGreaterThan(start);
    }
  }
  expect(Object.getOwnPropertyDescriptor(globalThis, "document")).toEqual(before);
}, 120_000);
