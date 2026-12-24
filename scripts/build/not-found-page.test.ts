import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  APP_NOT_FOUND_PAGES,
  NOT_FOUND_ENTRY,
  NOT_FOUND_PAGE,
  NOT_FOUND_TEMPLATE,
  buildNotFoundAssets,
  notFoundPage,
  notFoundPagePlugin,
} from "./not-found-page.ts";
import type { NotFoundAssets } from "./not-found-page.ts";

const WEB = join(import.meta.dirname, "../../apps/web");
const template = readFileSync(join(WEB, NOT_FOUND_TEMPLATE), "utf8");
const FONT = "assets/hanken-a1.woff2";
const ASSETS: NotFoundAssets = {
  script: "assets/not-found-b2.js",
  styles: ["assets/not-found-c3.css"],
  font: FONT,
  files: [
    { fileName: "assets/not-found-b2.js", source: "(()=>{})();" },
    { fileName: "assets/not-found-c3.css", source: "body{}" },
    { fileName: FONT, source: new Uint8Array([1, 2, 3]) },
  ],
};
const routePage = (route: string) => ({
  type: "asset",
  source: `<html><body><div id="root" data-page="${route}"><main></main></div></body></html>`,
});
/** The route pages the prerender wrote, as the plugin finds them in the bundle. */
const ROUTES = { "station.html": routePage("/station"), "fare.html": routePage("/fare") };

test("the page links its font, stylesheet and script, and loads nothing from another origin", () => {
  const page = notFoundPage(template, ASSETS);
  expect(page).toContain(
    '<link rel="preload" href="/assets/hanken-a1.woff2" as="font" type="font/woff2" crossorigin>',
  );
  expect(page).toContain('<link rel="stylesheet" href="/assets/not-found-c3.css">');
  expect(page).toContain('<script src="/assets/not-found-b2.js"></script>\n  </body>');
  expect(page).not.toContain("not-found:");
  expect(page).toContain('<a class="btn primary" href="/">');
  expect(page).toContain('<button class="btn ghost" id="back" type="button">');
  expect(page).toContain('href="https://github.com/tashfiqul-islam/metro-station-finder/issues"');
  // No other host is loaded, only linked.
  expect(page.match(/\s(?:src|href)="https?:/gu)).toEqual([' href="https:']);
});

test("a template without its placeholders, or with an inline script or style, fails", () => {
  expect(() => notFoundPage("<html></html>", ASSETS)).toThrow(
    "no single head and script placeholder",
  );
  const both = "<!-- not-found:head --><!-- not-found:script -->";
  expect(() => notFoundPage(`${both}<!-- not-found:head -->`, ASSETS)).toThrow("placeholder");
  expect(() => notFoundPage(`${both}<script>alert(1)</script>`, ASSETS)).toThrow("inline script");
  expect(() => notFoundPage(`${both}<style>a{}</style>`, ASSETS)).toThrow("inline style");
  expect(() => notFoundPage(`${both}<p style="x">`, ASSETS)).toThrow("inline style");
  expect(notFoundPage(`${both}<script src="/a.js"></script>`, ASSETS)).toContain("/a.js");
});

interface Emitted {
  readonly fileName: string;
  readonly source: string | Uint8Array;
}

/** Runs the plugin's `generateBundle` on a bundle and returns what it emitted. */
async function generate(
  bundle: Record<string, { readonly type: string; readonly source?: string | Uint8Array }>,
  assets: NotFoundAssets = ASSETS,
): Promise<Emitted[]> {
  const plugin = notFoundPagePlugin(() => Promise.resolve(assets));
  plugin.configResolved({ root: WEB });
  const emitted: Emitted[] = [];
  await plugin.generateBundle.handler.call(
    { emitFile: (file: Emitted) => (emitted.push(file), file.fileName) },
    {},
    bundle,
  );
  return emitted;
}

test("the plugin writes the page, its own files once, and the route pages for station/ and fare/", async () => {
  const emitted = await generate({
    ...ROUTES,
    [FONT]: { type: "asset", source: new Uint8Array([1, 2, 3]) },
  });
  expect(emitted.map(({ fileName }) => fileName)).toEqual([
    "assets/not-found-b2.js",
    "assets/not-found-c3.css",
    NOT_FOUND_PAGE,
    ...APP_NOT_FOUND_PAGES.map(([fileName]) => fileName),
  ]);
  expect(emitted.at(-2)?.source).toBe(ROUTES["station.html"].source);
  expect(emitted.at(-1)?.source).toBe(ROUTES["fare.html"].source);
  // A font the app lacks is written too.
  expect((await generate(ROUTES)).map(({ fileName }) => fileName)).toContain(FONT);
  // The Worker build has no pages.
  const { applyToEnvironment } = notFoundPagePlugin();
  expect(["client", "metro_station_finder"].map((name) => applyToEnvironment({ name }))).toEqual([
    true,
    false,
  ]);
});

/** The message a run failed with, or "resolved". */
const failure = (run: Promise<unknown>): Promise<string> =>
  run.then(
    () => "resolved",
    (error: unknown) => (error instanceof Error ? error.message : "not an Error"),
  );

test("the plugin fails on a missing or unprerendered route page and on a clashing file", async () => {
  expect(await failure(generate({ "fare.html": routePage("/fare") }))).toContain("no station.html");
  expect(await failure(generate({ ...ROUTES, "fare.html": routePage("/") }))).toContain(
    "fare.html is not prerendered",
  );
  expect(
    await failure(
      generate({
        ...ROUTES,
        [FONT]: { type: "asset", source: new Uint8Array([9]) },
      }),
    ),
  ).toContain(`${FONT} differs`);
});

test("the page's own build is one classic script, one stylesheet and the app's Latin font", async () => {
  const built = await buildNotFoundAssets(WEB);
  expect(built.script).toMatch(/^assets\/not-found-[\w-]+\.js$/u);
  expect(built.styles).toHaveLength(1);
  expect(built.styles[0]).toMatch(/^assets\/not-found-[\w-]+\.css$/u);
  expect(built.font).toMatch(/^assets\/hanken-grotesk-latin-wght-[\w-]+\.woff2$/u);
  expect(new Set(built.files.map(({ fileName }) => fileName))).toEqual(
    new Set([built.script, ...built.styles, built.font]),
  );
  const text = (name: string) =>
    String(built.files.find(({ fileName }) => fileName === name)?.source);
  // The stylesheet is a file of its own with the app's tokens and font; the script does not inject it.
  expect(text(built.styles[0] ?? "")).toContain(`url(/${built.font})`);
  expect(text(built.styles[0] ?? "")).toContain("--color-scene-wall");
  expect(text(built.script)).not.toContain("--color-scene-wall");
  expect(text(built.script)).not.toMatch(/^import|\bexport\b/mu);
}, 60_000);

test("a page build of any other shape fails", async () => {
  const root = mkdtempSync(join(tmpdir(), "metro-not-found-"));
  const entry = join(root, NOT_FOUND_ENTRY);
  const write = (name: string, text: string) => writeFileSync(join(dirname(entry), name), text);
  try {
    mkdirSync(dirname(entry), { recursive: true });
    write("not-found.ts", "console.log(1);");
    expect(await failure(buildNotFoundAssets(root))).toContain(
      "no single script, stylesheet and font",
    );
    write("not-found.ts", 'import "./page.css";');
    write(
      "page.css",
      '@font-face{font-family:a;src:url("./a.woff2")}body{background:url("./b.png")}',
    );
    write("a.woff2", "font");
    write("b.png", "image");
    expect(await failure(buildNotFoundAssets(root))).toContain("emitted a file it should not");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);
