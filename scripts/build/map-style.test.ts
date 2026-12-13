import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { extractTokens } from "../gates/design-contrast.ts";
import {
  MAP_STYLE_FILE,
  MAP_STYLE_TEMPLATE,
  mapStyle,
  renderMapStyle,
  writeMapStyle,
} from "./map-style.ts";

/**
 * planning#197 AC5: the Google styler arrays are generated from the map tokens, committed, and drift-tested. The
 * committed module must equal a fresh generation, so a token edited without running `bun run map-style` fails here.
 */
const tokensCss = readFileSync("apps/web/src/styles/tokens.css", "utf8");
const mapCss = readFileSync("apps/web/src/styles/tokens-map.css", "utf8");
const tokens = extractTokens(tokensCss, mapCss);
const style = mapStyle(tokens);

test("the committed map-style.generated.ts equals a fresh generation from the tokens", () => {
  expect(readFileSync(MAP_STYLE_FILE, "utf8")).toBe(renderMapStyle(style));
});

test("a changed map token changes the generated module (the drift check can go red)", () => {
  const edited = mapCss.replace(
    "--color-map-land-built: #ecf2f2;",
    "--color-map-land-built: #ecf2f3;",
  );
  expect(edited).not.toBe(mapCss);
  expect(renderMapStyle(mapStyle(extractTokens(tokensCss, edited)))).not.toBe(
    renderMapStyle(style),
  );
});

test("each theme has the handoff's 28 rules, in the template's order", () => {
  for (const theme of ["light", "dark"] as const) {
    expect(style.MAP_STYLE[theme]).toHaveLength(28);
    expect(
      style.MAP_STYLE[theme].map(({ featureType, elementType }) => `${featureType}|${elementType}`),
    ).toEqual(
      MAP_STYLE_TEMPLATE.map(([featureType, elementType]) => `${featureType}|${elementType}`),
    );
  }
});

test("points of interest and transit are off in both themes, except the park geometry", () => {
  for (const theme of ["light", "dark"] as const) {
    const rules = style.MAP_STYLE[theme].filter(
      ({ featureType }) => featureType.startsWith("poi") || featureType.startsWith("transit"),
    );
    const visibility = rules.map(
      ({ featureType, elementType, stylers }) =>
        `${featureType}|${elementType}|${stylers.flatMap((s) => ("visibility" in s ? [s.visibility] : [])).join(",")}`,
    );
    // The park geometry is the one rule turned on; every other poi and transit rule is off.
    expect(visibility).toEqual(["poi|all|off", "poi.park|geometry.fill|on", "transit|all|off"]);
  }
});

test("every colour in the output is a token value of that theme, and the background is map-bg", () => {
  for (const theme of ["light", "dark"] as const) {
    const values = new Set(Object.values(tokens[theme]).map((value) => value.toLowerCase()));
    const colours = style.MAP_STYLE[theme].flatMap(({ stylers }) =>
      stylers.flatMap((styler) => ("color" in styler ? [styler.color] : [])),
    );
    expect(colours.length).toBeGreaterThan(15);
    for (const colour of colours) {
      expect(colour).toMatch(/^#[0-9a-f]{6}$/u);
      expect(values.has(colour), `${theme} ${colour}`).toBe(true);
    }
    expect(style.MAP_BACKGROUND[theme]).toBe(tokens[theme]["--color-map-bg"]?.toLowerCase());
  }
});

test("the eight base-map roles are tokens in both themes, with the handoff's colours", () => {
  const expected = {
    "land-built": ["#ecf2f2", "#0b1111"],
    "land-natural": ["#e3eceb", "#0a1010"],
    boundary: ["#c4d3d5", "#1e2a2b"],
    locality: ["#2a2f36", "#d5d9de"],
    highway: ["#ffffff", "#1d2226"],
    "highway-edge": ["#bfcfd1", "#0a0d0e"],
    "road-local": ["#f6f9f9", "#111517"],
    "label-stroke": ["#f2f6f6", "#090e0e"],
  } as const;
  for (const [role, [light, dark]] of Object.entries(expected)) {
    expect(tokens.light[`--color-map-${role}`], role).toBe(light);
    expect(tokens.dark[`--color-map-${role}`], role).toBe(dark);
  }
});

test("a template colour whose token is missing fails the generation, naming the token", () => {
  expect(() => mapStyle(extractTokens(tokensCss))).toThrow("--color-map-");
});

test("the writer writes what a fresh generation renders", () => {
  const dir = mkdtempSync(join(tmpdir(), "metro197-map-style-"));
  try {
    const out = join(dir, "map-style.generated.ts");
    writeMapStyle(out);
    expect(readFileSync(out, "utf8")).toBe(renderMapStyle(style));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
