import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { ENTRIES, orphanAssets } from "./orphan-assets.ts";

/** Every TypeScript, TSX and CSS file under `apps/web/src`, by repository path with forward slashes. */
function webSources(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const entry of readdirSync("apps/web/src", { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.(?:css|tsx?)$/u.test(entry.name)) continue;
    const path = join(entry.parentPath, entry.name).replaceAll("\\", "/");
    files[path.slice(path.indexOf("apps/web/src/"))] = readFileSync(path, "utf8");
  }
  return files;
}

const MAIN = "apps/web/src/main.tsx";
const COMPONENTS = "apps/web/src/styles/components";
const SHAPES = "apps/web/src/icons/shapes";

test("planning#311 every component stylesheet and icon shape in the web app is reachable from an entry", () => {
  const files = webSources();
  expect(Object.keys(files)).toContain(`${COMPONENTS}/button.css`);
  expect(Object.keys(files)).toContain(`${SHAPES}/search.ts`);
  expect(orphanAssets(files)).toEqual([]);
});

test("planning#311 a planted orphan stylesheet and icon shape fail, in the real tree too", () => {
  const files = {
    ...webSources(),
    [`${COMPONENTS}/planted.css`]: ".planted { display: block; }",
    [`${SHAPES}/planted.ts`]: "export const planted = [];",
  };
  expect(orphanAssets(files)).toEqual([
    `${SHAPES}/planted.ts: reachable from no import`,
    `${COMPONENTS}/planted.css: reachable from no import`,
  ]);
});

test("planning#311 static, side-effect, re-export and dynamic imports and CSS @import all reach a file", () => {
  const files = {
    [MAIN]: [
      'import "./styles/index.css";',
      'import { a } from "./icons/shapes/a";',
      "import {\n  b,\n} from './icons/shapes/b.ts';",
      'export { c } from "./icons/shapes/c";',
      'const lazy = () => import("./lazy");',
    ].join("\n"),
    "apps/web/src/lazy.tsx": 'import "./styles/components/lazy.css?inline";',
    "apps/web/src/styles/index.css":
      '@import "./components/shell.css";\n@import url(./components/url.css);',
    [`${COMPONENTS}/shell.css`]: "",
    [`${COMPONENTS}/url.css`]: "",
    [`${COMPONENTS}/lazy.css`]: "",
    [`${SHAPES}/a.ts`]: "",
    [`${SHAPES}/b.ts`]: "",
    [`${SHAPES}/c.ts`]: "",
  };
  expect(orphanAssets(files, [MAIN])).toEqual([]);
});

test("planning#311 an importer that is itself unreachable, a test, a type import or a comment does not count", () => {
  const files = {
    [MAIN]: [
      'import type { D } from "./icons/shapes/d";',
      '// import "./styles/components/commented.css";',
      '/* import { e } from "./icons/shapes/e"; */',
    ].join("\n"),
    "apps/web/src/dead.tsx": 'import "./styles/components/dead.css";',
    "apps/web/src/main.test.tsx": 'import { f } from "./icons/shapes/f";',
    "apps/web/src/styles/dead.css": '@import "./components/via-dead.css";',
    [`${COMPONENTS}/commented.css`]: "",
    [`${COMPONENTS}/dead.css`]: "",
    [`${COMPONENTS}/via-dead.css`]: "",
    [`${SHAPES}/d.ts`]: "",
    [`${SHAPES}/e.ts`]: "",
    [`${SHAPES}/f.ts`]: "",
  };
  expect(orphanAssets(files, [MAIN])).toEqual([
    `${SHAPES}/d.ts: reachable from no import`,
    `${SHAPES}/e.ts: reachable from no import`,
    `${SHAPES}/f.ts: reachable from no import`,
    `${COMPONENTS}/commented.css: reachable from no import`,
    `${COMPONENTS}/dead.css: reachable from no import`,
    `${COMPONENTS}/via-dead.css: reachable from no import`,
  ]);
});

test("planning#311 import.meta.glob in a reachable module fails closed; in a test it is ignored", () => {
  const files = {
    [MAIN]: 'const all = import.meta.glob("./icons/shapes/*.ts");',
    "apps/web/src/icons/Icon.test.tsx": 'const all = import.meta.glob("./shapes/*.ts");',
    [`${SHAPES}/g.ts`]: "",
  };
  expect(orphanAssets(files, [MAIN])).toEqual([
    `${MAIN}: uses import.meta.glob, which this gate cannot follow`,
    `${SHAPES}/g.ts: reachable from no import`,
  ]);
});

test("planning#311 a missing entry is a finding, not an empty graph that passes", () => {
  expect(ENTRIES).toContain(MAIN);
  expect(orphanAssets({}, [MAIN])).toEqual([`${MAIN}: entry is missing`]);
});
