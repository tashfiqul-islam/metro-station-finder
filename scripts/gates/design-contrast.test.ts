import { readFileSync } from "node:fs";

import {
  BASE_MAP_PAIRS,
  PAIRS,
  composite,
  contrastRatio,
  evaluatePairs,
  extractReducedTransparency,
  extractTokens,
  luminance,
  parseColor,
  surfaces,
  withReducedTransparency,
} from "./design-contrast.ts";
import type { PairResult, PairRow } from "./design-contrast.ts";

const css = readFileSync("apps/web/src/styles/tokens.css", "utf8");
const partsCss = readFileSync("apps/web/src/styles/tokens-parts.css", "utf8");
const mapCss = readFileSync("apps/web/src/styles/tokens-map.css", "utf8");
const tokens = extractTokens(css, partsCss, mapCss);
const failures = (results: readonly PairResult[]) =>
  results.filter((r) => !r.pass).map((r) => `${r.use}: ${r.fg} on ${r.bg} ${r.ratio.toFixed(2)}`);

test("parseColor reads six-digit hex, rgb() and rgb() with alpha, and rejects anything else", () => {
  expect(parseColor("#0B7A84")).toEqual([11, 122, 132, 1]);
  expect(parseColor(" rgb(11 122 132) ")).toEqual([11, 122, 132, 1]);
  expect(parseColor("rgb(255 255 255 / 0.92)")).toEqual([255, 255, 255, 0.92]);
  expect(() => parseColor("red")).toThrow("not a colour this check understands: red");
  expect(() => parseColor("#fff")).toThrow("not a colour");
});

test("luminance and contrast match the WCAG definitions", () => {
  expect(luminance([0, 0, 0, 1])).toBe(0);
  expect(contrastRatio([255, 255, 255, 1], [0, 0, 0, 1])).toBeCloseTo(21, 10);
  expect(contrastRatio([120, 120, 120, 1], [120, 120, 120, 1])).toBe(1);
  // A published WCAG example: #767676 on white is 4.54:1.
  expect(contrastRatio([118, 118, 118, 1], [255, 255, 255, 1])).toBeCloseTo(4.54, 2);
});

test("the token files define both themes with the same names, the OS fallback equals dark, and no colour is in two files", () => {
  expect(Object.keys(tokens.light).length).toBeGreaterThan(100);
  for (const name of Object.keys(tokens.darkOverrides))
    expect(tokens.light[name], name).toBeDefined();
  expect(tokens.fallbackOverrides).toEqual(tokens.darkOverrides);
  expect(tokens.dark["--color-bg"]?.toLowerCase()).toBe("#060a0a");
  const core = extractTokens(css);
  for (const source of [partsCss, mapCss]) {
    const part = extractTokens(source);
    expect(Object.keys(part.light).length).toBeGreaterThan(5);
    expect(part.fallbackOverrides).toEqual(part.darkOverrides);
    for (const name of Object.keys(part.light)) expect(core.light[name], name).toBeUndefined();
  }
  // The shell paints the map background, so that one colour stays in the entry file.
  expect(core.light["--color-map-bg"]).toBeDefined();
});

test("the pair table is the handoff's 81 rows less the three removed notice-title rows (planning#272), plus the route's two (planning#372)", () => {
  expect(PAIRS).toHaveLength(80);
  expect(PAIRS.filter(([kind]) => kind === "text")).toHaveLength(50);
  expect(new Set(PAIRS.map(([, use, fg, bg]) => `${use}|${fg}|${bg}`)).size).toBe(80);
});

/** The header brand (METRO-105): not in the handoff table, so checked here with the same rules. */
const BRAND_PAIRS: readonly PairRow[] = [
  ["non-text", "Mark ink on the tile gradient start", "brand-tile-ink", "brand-tile-a", 3],
  ["non-text", "Mark ink on the tile gradient end", "brand-tile-ink", "brand-tile-b", 3],
  ["text", "Wordmark on the phone brand pill", "fg", "glass-thick", 4.5],
  ["text", "Second word of the wordmark in the header", "muted-fg", "glass-thick", 4.5],
];

const reduced = extractReducedTransparency(css);

for (const theme of ["light", "dark"] as const) {
  test(`every ${theme} pair, the header brand and the base map labels (planning#197) meet their WCAG ratio`, () => {
    expect(evaluatePairs(tokens[theme])).toHaveLength(80);
    expect(evaluatePairs(tokens[theme], BASE_MAP_PAIRS)).toHaveLength(13);
    expect(
      failures(evaluatePairs(tokens[theme], [...PAIRS, ...BRAND_PAIRS, ...BASE_MAP_PAIRS])),
    ).toEqual([]);
  });

  test(`translucent ${theme} surfaces are judged at their worst backdrop`, () => {
    const fg = parseColor(tokens[theme]["--color-fg"] ?? "");
    for (const name of ["glass", "raised", "muted", "muted-2", "accent-soft"]) {
      const candidates = surfaces(tokens[theme], name);
      expect(candidates.length, name).toBeGreaterThan(1);
      const [row] = evaluatePairs(tokens[theme], [["text", name, "fg", name, 4.5]]);
      expect(row?.ratio, name).toBe(Math.min(...candidates.map((c) => contrastRatio(fg, c))));
    }
  });

  test(`under reduced transparency the ${theme} glass is solid and every pair still passes`, () => {
    const solid = withReducedTransparency(tokens[theme], reduced.overrides);
    expect(solid["--color-glass"]).toBe(tokens[theme]["--color-glass-solid"]);
    expect(solid["--color-glass-thick"]).toBe(tokens[theme]["--color-glass-solid"]);
    expect(solid["--blur"]).toBe("none");
    expect(surfaces(solid, "glass")).toHaveLength(1);
    expect(failures(evaluatePairs(solid))).toEqual([]);
  });
}

test('"a on b" paints token a over every surface b can be, and chains read right to left', () => {
  const light = tokens.light;
  const card = parseColor(light["--color-card"] ?? "");
  const soft = parseColor(light["--color-accent-soft"] ?? "");
  expect(surfaces(light, "accent-soft on card")).toEqual([composite(soft, card)]);
  expect(surfaces(light, "muted on glass-thick")).toHaveLength(2);
});

test("a weakened token fails its pairs, and a missing token is a loud error", () => {
  const failing = evaluatePairs({ ...tokens.light, "--color-muted-fg": "#C0C4CC" }).filter(
    (result) => !result.pass,
  );
  expect(failing.length).toBeGreaterThan(5);
  expect(failing.every((result) => result.fg === "muted-fg")).toBe(true);
  expect(() => evaluatePairs({}, [["text", "x", "fg", "bg", 4.5]])).toThrow(
    "missing token --color-fg",
  );
});

test("reduced transparency overrides the glass tokens under every theme selector, after all of them", () => {
  // The dark selectors are more specific than a bare :root, so each needs its own entry (METRO-105 review).
  expect(reduced.selectors).toEqual([
    ":root",
    ':root[data-theme="dark"]',
    ":root:not([data-theme])",
  ]);
  expect(reduced.overrides).toEqual({
    "--color-glass": "var(--color-glass-solid)",
    "--color-glass-thick": "var(--color-glass-solid)",
    "--color-pop": "var(--color-glass-solid)",
    "--blur": "none",
  });
  expect(reduced.lastInFile).toBe(true);
});

test("extractReducedTransparency reports a missing rule, and a rule placed before the dark blocks", () => {
  expect(extractReducedTransparency("body { color: red; }")).toEqual({
    selectors: [],
    overrides: {},
    lastInFile: false,
  });
  const early = extractReducedTransparency(
    "@media (prefers-reduced-transparency: reduce) { :root { --blur: none; } } " +
      ':root[data-theme="dark"] { --a: 1; }',
  );
  expect(early.selectors).toEqual([":root"]);
  expect(early.lastInFile).toBe(false);
  expect(
    extractReducedTransparency("@media (prefers-reduced-transparency: reduce) { }").selectors,
  ).toEqual([]);
});
