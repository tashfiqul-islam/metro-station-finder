import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { isRecord } from "../lib/guards";

const read = (file: string): unknown => JSON.parse(readFileSync(resolve(file), "utf8"));

function scripts(): Record<string, unknown> {
  const manifest = read("package.json");
  if (!isRecord(manifest) || !isRecord(manifest["scripts"])) throw new Error("no scripts");
  return manifest["scripts"];
}

function workspace(name: string): Record<string, unknown> {
  const config = read("knip.json");
  if (!isRecord(config) || !isRecord(config["workspaces"])) throw new Error("no workspaces");
  const found = config["workspaces"][name];
  if (!isRecord(found)) throw new Error(`no knip workspace ${name}`);
  return found;
}

// planning#188: the production run sees only code that ships. Exports are left to the default run, which counts
// tests as consumers, because 61 exports are deliberate test seams (pinned constants, unit-tested helpers and
// the types of provider fakes); reporting them in production mode would need `@internal` tags or a rewrite.
test("planning#188 check runs Knip in production mode for files and dependencies", () => {
  expect(scripts()["unused:production"]).toBe(
    "knip --production --include files,dependencies,unlisted,binaries",
  );
  const steps = String(scripts()["check"])
    .split("&&")
    .map((step) => step.trim());
  expect(steps).toContain("bun run unused");
  expect(steps).toContain("bun run unused:production");
});

// planning#244: the build's prerender of `/` (`src/prerender.tsx`, run by `scripts/build/prerender.ts`) is production code
// too: its markup ships in index.html. planning#324: so is the 404 page's own build (`src/not-found/not-found.ts`, run by
// `scripts/build/not-found-page.ts`).
test("planning#188 the web production entries are the app, the offline shell worker, the prerender of / and the 404 page", () => {
  expect(workspace("apps/web")["entry"]).toEqual([
    "src/main.tsx!",
    "src/sw/sw.ts!",
    "src/prerender.tsx!",
    "src/not-found/not-found.ts!",
  ]);
});

// planning#221: with no `entry` in knip.json, Knip uses its default entries, which include `src/index.{ts,...}`
// (knip.dev "Entry files", Context7 /webpro-nl/knip), so the explicit entry was redundant and Knip printed a
// configuration hint. A custom `entry` would replace those defaults, hence undefined here. The Worker module is that
// file: wrangler.jsonc `main`. Proven on the real tree: an orphan file in apps/api/src fails `unused:production`.
test("planning#188 the API production entry is the Worker module, Knip's default src/index.ts", () => {
  expect(workspace("apps/api")["entry"]).toBeUndefined();
  expect(existsSync(resolve("apps/api/src/index.ts"))).toBe(true);
  const wrangler: unknown = Bun.JSON5.parse(
    readFileSync(resolve("apps/api/wrangler.jsonc"), "utf8"),
  );
  expect(isRecord(wrangler) ? wrangler["main"] : null).toBe("src/index.ts");
});

test("planning#188 every workspace project pattern marks production code with !", () => {
  for (const name of ["apps/web", "apps/api", "packages/core", "packages/contracts"]) {
    const project = workspace(name)["project"];
    if (!Array.isArray(project)) throw new Error(`${name} has no project patterns`);
    for (const pattern of project) expect(String(pattern), name).toMatch(/!$/u);
  }
});

// Each exclusion is a whole file or folder that no production code imports yet, with the reason it stays. planning#311:
// the icon shapes are no longer one: production code imports every shape, and orphan-assets.test.ts fails one it does not.
test("planning#188 the only files kept out of the web production set are the two agreed ones", () => {
  const project = workspace("apps/web")["project"];
  expect(Array.isArray(project) ? project.filter((p) => String(p).startsWith("!")) : null).toEqual([
    "!src/**/*-fakes.ts!", // test helper that only tests import
    "!src/shell/SectionNav.tsx!", // the handoff section nav; planning#160 wires it next
  ]);
});
