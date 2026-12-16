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
  type RenderedPage,
} from "./prerender.ts";

const SHELL =
  '<html><head><link rel="canonical" href="https://example.test/" />' +
  '<meta property="og:url" content="https://example.test/" />' +
  '<link rel="preload" href="/assets/font.woff2" as="font" type="font/woff2" crossorigin />' +
  "<title>Nearest Metro station</title>" +
  '<link rel="stylesheet" crossorigin href="/assets/index-a.css">' +
  '</head><body><div id="root"></div></body></html>';
const MARKUP = '<div class="app"><main><h1>Route and fare</h1></main></div>';
const FARE: RenderedPage = { path: "/fare", title: "Route and fare", html: MARKUP };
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

  test("allows a control that turns the browser's restore off", () => {
    const html = `${MARKUP}<input type="radio" name="a" autoComplete="off" value="b"/>`;
    expect(routePage(SHELL, { ...FARE, html }, PRELOADS)).toContain(html);
  });

  test("keeps the root URL for / and escapes the title", () => {
    const page = routePage(SHELL, { path: "/", title: 'A <b> & "c"', html: MARKUP }, PRELOADS);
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

test("planning#305 a station's page gets its own URL, title and file under its route's folder", () => {
  const page = routePage(
    SHELL,
    { path: "/station/farmgate", title: "Farmgate station", html: MARKUP },
    PRELOADS,
  );
  expect(page).toContain('<link rel="canonical" href="https://example.test/station/farmgate" />');
  expect(page).toContain(
    '<meta property="og:url" content="https://example.test/station/farmgate" />',
  );
  expect(page).toContain("<title>Farmgate station</title>");
  expect(page).toContain('<div id="root" data-page="/station/farmgate">');
  expect(pageFile("/station/farmgate")).toBe("station/farmgate.html");
});

test("planning#306 a fare pair's page gets its own URL and file under its route's folder", () => {
  const page = routePage(
    SHELL,
    { path: "/fare/alder-gate/birch-row", title: "Route and fare", html: MARKUP },
    PRELOADS,
  );
  expect(page).toContain(
    '<link rel="canonical" href="https://example.test/fare/alder-gate/birch-row" />',
  );
  expect(page).toContain('<div id="root" data-page="/fare/alder-gate/birch-row">');
  expect(pageFile("/fare/alder-gate/birch-row")).toBe("fare/alder-gate/birch-row.html");
});

test("planning#306 missingFarePages names each ordered pair of two stations with no page", () => {
  const stations = [{ id: "alder-gate" }, { id: "birch-row" }];
  const pages = new Map([["/fare/alder-gate/birch-row", ""]]);
  expect(missingFarePages(pages, stations)).toEqual([
    "fare/birch-row/alder-gate.html is missing: every pair of stations has a fare page",
  ]);
  pages.set("/fare/birch-row/alder-gate", "");
  expect(missingFarePages(pages, stations)).toEqual([]);
});

test("planning#305 missingStationPages names each station with no page of its own", () => {
  const stations = [{ id: "alder-gate" }, { id: "birch-row" }];
  const pages = new Map([["/station/alder-gate", ""]]);
  expect(missingStationPages(pages, stations)).toEqual([
    "station/birch-row.html is missing: every station has a page of its own",
  ]);
  pages.set("/station/birch-row", "");
  expect(missingStationPages(pages, stations)).toEqual([]);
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
  "assets/fare.js": chunk(
    "assets/fare.js",
    "/app/src/features/fare/FareScreen.tsx",
    [],
    ["assets/fare.css"],
  ),
});

describe("planning#300 prerenderPlugin", () => {
  const HOME: RenderedPage = { path: "/", title: "Nearest Metro station", html: MARKUP };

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
    expect(emitted.map(({ fileName }) => fileName)).toEqual(["fare.html"]);
    const fare = emitted[0]?.source ?? "";
    expect(fare).toContain('<link rel="modulepreload" crossorigin href="/assets/fare.js">');
    expect(fare).toContain('<link rel="stylesheet" crossorigin href="/assets/fare.css">');
    expect(fare).not.toContain("assets/nearby");
    expect(fare).toContain("<title>Route and fare</title>");
    expect(plugin.applyToEnvironment({ name: "client" })).toBe(true);
    expect(plugin.applyToEnvironment({ name: "metro_scaffold" })).toBe(false);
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

  test("planning#305 fails the build when a station of the line has no page", async () => {
    const plugin = prerenderPlugin(async () => [HOME], [{ id: "alder-gate" }]);
    expect(
      await failure(plugin.generateBundle.handler.call({ emitFile: () => "" }, {}, bundle())),
    ).toContain("station/alder-gate.html is missing");
  });

  test("planning#306 fails the build when a pair of stations has no fare page", async () => {
    const plugin = prerenderPlugin(async () => [HOME], [{ id: "alder-gate" }, { id: "birch-row" }]);
    expect(
      await failure(plugin.generateBundle.handler.call({ emitFile: () => "" }, {}, bundle())),
    ).toContain("fare/alder-gate/birch-row.html is missing");
  });
});

test("planning#306 pagesOf reads one process's pages in the order asked, and refuses any other shape", () => {
  const page = { html: "<main></main>", title: "Route and fare", paths: [] };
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

/** A fare page's end, as the ticket draws it. */
const endName = (name: string): string => `<span class="ticket__end-name">${name}</span>`;

// The real prerender: a server build of `apps/web/src/prerender.tsx`, run in processes of their own on a happy-dom
// document at each page's path (all pages but `/` in one, planning#306), so this test never loads the built bundle or
// the document's globals.
test("planning#244 planning#300 renderInNode draws every route's screen without a Suspense boundary and leaves this process's globals alone", async () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "document");
  const pages = await renderInNode(join(import.meta.dir, "..", "..", "apps", "web"));
  expect(pages.map(({ path, title }) => [path, title])).toEqual([
    ["/", "Nearest Metro station"],
    ["/fare", "Route and fare"],
    ["/line", "Line 6"],
    ["/settings", "Settings"],
    ["/station", "Station"],
    // planning#305: every station's own page, titled with its name.
    ...baselineDataset.stations.map(({ id, name }) => [`/station/${id}`, `${name} station`]),
    // planning#306: every ordered pair's fare page, under the route's title.
    ...baselineDataset.stations.flatMap((from) =>
      baselineDataset.stations
        .filter((to) => to !== from)
        .map((to) => [`/fare/${from.id}/${to.id}`, "Route and fare"]),
    ),
  ]);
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
