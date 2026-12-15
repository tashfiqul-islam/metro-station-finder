import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vitest";

import { MAP_STYLE_RULES, MissingMapToken, readRootToken, resolveMapStyle } from "./map-style";
import type { MapStyleRule } from "./map-style";

/** A fake computed style: every map token resolves to a distinct colour made from its name. */
const names: string[] = [
  ...new Set(
    MAP_STYLE_RULES.flatMap(([, , stylers]) =>
      stylers.flatMap((styler) => ("token" in styler ? [styler.token] : [])),
    ),
  ),
];
const fake = (name: string): string => `#${String(names.indexOf(name)).padStart(6, "0")}`;
const read = (name: string): string => (names.includes(name) ? ` ${fake(name)} `.trim() : "");

const without = (missing: string) => (name: string) => (name === missing ? "" : read(name));

const visibilities = (rule: MapStyleRule): string =>
  rule.stylers.flatMap((s) => ("visibility" in s ? [s.visibility] : [])).join(",");

test("planning#197 AC5 the builder gives the handoff's 28 rules with every colour read from its token", () => {
  const style = resolveMapStyle(read);
  expect(style).toHaveLength(28);
  expect(style[0]).toEqual({
    featureType: "all",
    elementType: "geometry",
    stylers: [{ color: fake("--color-map-bg") }],
  });
  expect(
    style.find((r) => r.featureType === "water" && r.elementType === "labels.text.stroke"),
  ).toEqual({
    featureType: "water",
    elementType: "labels.text.stroke",
    stylers: [{ color: fake("--color-map-water") }, { weight: 2 }],
  });
  // Eight new roles and seven existing tokens; no colour in the module itself.
  expect(names).toHaveLength(15);
  const colours = style.flatMap((r) => r.stylers.flatMap((s) => ("color" in s ? [s.color] : [])));
  for (const colour of colours) expect(names.map(fake)).toContain(colour);
});

test("planning#197 AC5 points of interest and transit are off, except the park geometry", () => {
  const rules = resolveMapStyle(read).filter(
    ({ featureType }) => featureType.startsWith("poi") || featureType.startsWith("transit"),
  );
  expect(rules.map((r) => `${r.featureType}|${r.elementType}|${visibilities(r)}`)).toEqual([
    "poi|all|off",
    "poi.park|geometry.fill|on",
    "transit|all|off",
  ]);
});

test("planning#197 a missing or empty token throws, never a default colour", () => {
  for (const missing of ["--color-map-land-built", "--color-map-bg"])
    expect(() => resolveMapStyle(without(missing))).toThrow(MissingMapToken);
});

test("planning#197 each resolution reads the tokens again, so a theme switch gets the new values", () => {
  let dark = false;
  const live = (name: string): string =>
    dark && name === "--color-map-bg" ? "#000001" : read(name);
  expect(resolveMapStyle(live)[0]?.stylers).toEqual([{ color: fake("--color-map-bg") }]);
  dark = true;
  expect(resolveMapStyle(live)[0]?.stylers).toEqual([{ color: "#000001" }]);
});

test("planning#197 the app reads a token from the root's computed style, trimmed", () => {
  document.documentElement.style.setProperty("--color-map-test-only", " #123456 ");
  try {
    expect(readRootToken("--color-map-test-only")).toBe("#123456");
    expect(readRootToken("--color-map-not-defined")).toBe("");
  } finally {
    document.documentElement.style.removeProperty("--color-map-test-only");
  }
});

const roadAs = (value: string) => (name: string) =>
  name === "--color-map-road" ? value : read(name);
const roadFill = (style: MapStyleRule[]) =>
  style.find((r) => r.featureType === "road" && r.elementType === "geometry.fill")?.stylers;

test("planning#197 a minified three-digit token is written out in full, and a non-hex value throws", () => {
  expect(roadFill(resolveMapStyle(roadAs("#FFF")))).toEqual([{ color: "#ffffff" }]);
  expect(roadFill(resolveMapStyle(roadAs("#0B7A84")))).toEqual([{ color: "#0b7a84" }]);
  for (const bad of ["white", "rgb(1 2 3)", "#12345", "#1234567"])
    expect(() => resolveMapStyle(roadAs(bad)), bad).toThrow(MissingMapToken);
});

/** The declarations of the first rule whose selector starts with `selector`, as name to value. */
function block(css: string, selector: string): Record<string, string> {
  const start = css.indexOf(selector);
  if (start === -1) throw new Error(`no ${selector} block`);
  const body = css.slice(css.indexOf("{", start) + 1, css.indexOf("}", start));
  return Object.fromEntries(
    [...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/gu)].map((m) => [m[1] ?? "", (m[2] ?? "").trim()]),
  );
}

/** The declarations of `selector`'s first rule inside the OS-dark media block (System theme, dark OS). */
const osDarkBlock = (css: string, selector: string): Record<string, string> => {
  const media = css.indexOf("@media (prefers-color-scheme: dark)");
  if (media === -1) throw new Error("no OS-dark block");
  return block(css.slice(media), selector);
};

test("planning#197 AC5 the style values come from the shipped tokens, in light, in dark and in OS dark", () => {
  // Read as files: Vitest does not hand CSS to a test as text.
  const core = readFileSync(join(import.meta.dirname, "../../styles/tokens.css"), "utf8");
  const map = readFileSync(join(import.meta.dirname, "../../styles/tokens-map.css"), "utf8");
  const light = { ...block(core, ":root {"), ...block(map, ":root {") };
  const dark = {
    ...light,
    ...block(core, ':root[data-theme="dark"]'),
    ...block(map, ':root[data-theme="dark"]'),
  };
  const osDark = {
    ...light,
    ...osDarkBlock(core, ":root:not([data-theme])"),
    ...osDarkBlock(map, ":root:not([data-theme])"),
  };
  for (const tokens of [light, dark, osDark]) {
    const style = resolveMapStyle((name) => tokens[name] ?? "");
    for (const [index, [, , stylers]] of MAP_STYLE_RULES.entries()) {
      const want = stylers.flatMap((s) => ("token" in s ? [tokens[s.token]?.toLowerCase()] : []));
      const got = style[index]?.stylers.flatMap((s) => ("color" in s ? [s.color] : []));
      expect(got).toEqual(want);
    }
  }
  // The two themes differ, so the style follows the theme.
  expect(resolveMapStyle((name) => dark[name] ?? "")).not.toEqual(
    resolveMapStyle((name) => light[name] ?? ""),
  );
  // Under System on a dark OS the map is the chosen dark theme's map (planning#230).
  expect(resolveMapStyle((name) => osDark[name] ?? "")).toEqual(
    resolveMapStyle((name) => dark[name] ?? ""),
  );
});
