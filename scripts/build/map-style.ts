import { readFileSync, writeFileSync } from "node:fs";

import { extractTokens } from "../gates/design-contrast.ts";
import type { ThemeTokens } from "../gates/design-contrast.ts";

/**
 * planning#197: the Google base map's styler arrays, generated from the map tokens so each colour has one source
 * (`tokens.css` for `--color-map-bg`, `tokens-map.css` for the rest). The template is the 28-rule layout of the
 * design handoff's `map-style.light.json` and `map-style.dark.json` (revision 10), with a token role in place of
 * every colour; the handoff files themselves are not copied. Edit a token, then run `bun run map-style`;
 * `map-style.test.ts` fails while the committed module differs from a fresh generation.
 */

export const MAP_STYLE_FILE = "apps/web/src/adapters/maps/map-style.generated.ts";

const TOKEN_FILES = ["apps/web/src/styles/tokens.css", "apps/web/src/styles/tokens-map.css"];

type Visibility = "on" | "off" | "simplified";
/** A template styler: a colour names its token role (`--color-map-<role>`). */
type TemplateStyler =
  | { readonly role: string }
  | { readonly visibility: Visibility }
  | { readonly weight: number };
type TemplateRule = readonly [featureType: string, elementType: string, stylers: TemplateStyler[]];

export type MapStyler =
  | { readonly color: string }
  | { readonly visibility: Visibility }
  | { readonly weight: number };

export interface MapStyleRule {
  readonly featureType: string;
  readonly elementType: string;
  readonly stylers: readonly MapStyler[];
}

const off: TemplateStyler = { visibility: "off" };
const role = (name: string): TemplateStyler => ({ role: name });
const weight = (value: number): TemplateStyler => ({ weight: value });

/** The handoff's rule layout, in its order. Points of interest and transit are off; parks keep their fill. */
export const MAP_STYLE_TEMPLATE: readonly TemplateRule[] = [
  ["all", "geometry", [role("bg")]],
  ["all", "labels.icon", [off]],
  ["all", "labels.text.fill", [role("area")]],
  ["all", "labels.text.stroke", [role("label-stroke"), weight(3)]],
  ["landscape.man_made", "geometry.fill", [role("land-built")]],
  ["landscape.natural", "geometry.fill", [role("land-natural")]],
  ["administrative", "geometry.stroke", [role("boundary"), weight(0.8)]],
  ["administrative.land_parcel", "all", [off]],
  ["administrative.country", "labels", [off]],
  ["administrative.province", "labels", [off]],
  ["administrative.locality", "labels.text.fill", [role("locality")]],
  ["administrative.neighborhood", "labels.text.fill", [role("area")]],
  ["poi", "all", [off]],
  ["poi.park", "geometry.fill", [{ visibility: "on" }, role("park")]],
  ["road", "geometry.fill", [role("road")]],
  ["road", "geometry.stroke", [role("road-edge"), weight(0.6)]],
  ["road", "labels.text.fill", [role("area")]],
  ["road", "labels.text.stroke", [role("label-stroke"), weight(3)]],
  ["road.highway", "geometry.fill", [role("highway")]],
  ["road.highway", "geometry.stroke", [role("highway-edge"), weight(0.8)]],
  ["road.arterial", "geometry.fill", [role("road")]],
  ["road.local", "geometry.fill", [role("road-local")]],
  ["road.local", "geometry.stroke", [off]],
  ["road.local", "labels", [{ visibility: "simplified" }]],
  ["transit", "all", [off]],
  ["water", "geometry.fill", [role("water")]],
  ["water", "labels.text.fill", [role("water-ink")]],
  ["water", "labels.text.stroke", [role("water"), weight(2)]],
];

type Theme = "light" | "dark";
const THEMES: readonly Theme[] = ["light", "dark"];

export interface MapStyleData {
  readonly MAP_STYLE: Readonly<Record<Theme, readonly MapStyleRule[]>>;
  readonly MAP_BACKGROUND: Readonly<Record<Theme, string>>;
}

function colour(tokens: Readonly<Record<string, string>>, name: string): string {
  const value = tokens[`--color-map-${name}`]?.toLowerCase();
  if (value === undefined || !/^#[0-9a-f]{6}$/u.test(value))
    throw new Error(`--color-map-${name} is missing or not a six-digit hex colour`);
  return value;
}

/** The styler arrays and map background of both themes, every colour read from the tokens. */
export function mapStyle(tokens: ThemeTokens): MapStyleData {
  const rules = (theme: Theme): MapStyleRule[] =>
    MAP_STYLE_TEMPLATE.map(([featureType, elementType, stylers]) => ({
      featureType,
      elementType,
      stylers: stylers.map((styler) =>
        "role" in styler ? { color: colour(tokens[theme], styler.role) } : styler,
      ),
    }));
  return {
    MAP_STYLE: { light: rules("light"), dark: rules("dark") },
    MAP_BACKGROUND: { light: colour(tokens.light, "bg"), dark: colour(tokens.dark, "bg") },
  };
}

const stylerText = (styler: MapStyler): string => {
  if ("color" in styler) return `{ color: "${styler.color}" }`;
  if ("visibility" in styler) return `{ visibility: "${styler.visibility}" }`;
  return `{ weight: ${String(styler.weight)} }`;
};

/** The generated module, in the layout `oxfmt` keeps, so the formatter and the drift test agree. */
export function renderMapStyle({ MAP_STYLE, MAP_BACKGROUND }: MapStyleData): string {
  const theme = (name: Theme): string[] => [
    `  ${name}: [`,
    ...MAP_STYLE[name].flatMap((rule) => [
      "    {",
      `      featureType: "${rule.featureType}",`,
      `      elementType: "${rule.elementType}",`,
      `      stylers: [${rule.stylers.map(stylerText).join(", ")}],`,
      "    },",
    ]),
    "  ],",
  ];
  return [
    "// Generated by scripts/build/map-style.ts from the --color-map-* tokens (planning#197). Do not edit: change a",
    "// token in tokens.css or tokens-map.css, then run `bun run map-style`.",
    "",
    "/** The Google map's background per theme (`backgroundColor`, initial only): `--color-map-bg`. */",
    "export const MAP_BACKGROUND = {",
    ...THEMES.map((name) => `  ${name}: "${MAP_BACKGROUND[name]}",`),
    "} as const;",
    "",
    "/** The styler arrays per theme (`MapOptions.styles`, raster map, no map ID). */",
    "export const MAP_STYLE = {",
    ...THEMES.flatMap(theme),
    "} as const;",
    "",
  ].join("\n");
}

/** Reads the token files and writes the module (to `out`; a test passes a scratch file). */
export function writeMapStyle(out: string = MAP_STYLE_FILE): void {
  const [core = "", map = ""] = TOKEN_FILES.map((file) => readFileSync(file, "utf8"));
  writeFileSync(out, renderMapStyle(mapStyle(extractTokens(core, map))));
}

if (import.meta.main) writeMapStyle();
