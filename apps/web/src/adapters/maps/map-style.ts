/**
 * The Google base map's styler arrays (planning#197, ADR-0009 amendment 4): the rule layout of the design handoff's
 * `map-style.light.json` and `map-style.dark.json` (revision 10, 28 rules), with a map token in place of every
 * colour. The colours are read from the live CSS tokens when the map is made and on each theme switch, so the
 * tokens stay their one source (`tokens.css` for `--color-map-bg`, `tokens-map.css` for the rest). Points of
 * interest and the transit layer are off; parks keep their fill. A raster map with no map ID is required: a map ID
 * or a vector map ignores `styles`.
 */

type Visibility = "on" | "off" | "simplified";

/** A colour styler names its token; the others are literal. */
type RuleStyler =
  | { readonly token: `--color-map-${string}` }
  | { readonly visibility: Visibility }
  | { readonly weight: number };

/** One styler as Google takes it (`MapTypeStyler`). Arrays are mutable because `MapTypeStyle` declares them so. */
type MapStyler = { color: string } | { visibility: Visibility } | { weight: number };

/** One rule as Google takes it (`MapTypeStyle`). */
export interface MapStyleRule {
  featureType: string;
  elementType: string;
  stylers: MapStyler[];
}

const off = { visibility: "off" } as const;
const token = (name: `--color-map-${string}`) => ({ token: name }) as const;

/** The handoff's 28 rules, in its order. */
export const MAP_STYLE_RULES: readonly (readonly [string, string, readonly RuleStyler[]])[] = [
  ["all", "geometry", [token("--color-map-bg")]],
  ["all", "labels.icon", [off]],
  ["all", "labels.text.fill", [token("--color-map-area")]],
  ["all", "labels.text.stroke", [token("--color-map-label-stroke"), { weight: 3 }]],
  ["landscape.man_made", "geometry.fill", [token("--color-map-land-built")]],
  ["landscape.natural", "geometry.fill", [token("--color-map-land-natural")]],
  ["administrative", "geometry.stroke", [token("--color-map-boundary"), { weight: 0.8 }]],
  ["administrative.land_parcel", "all", [off]],
  ["administrative.country", "labels", [off]],
  ["administrative.province", "labels", [off]],
  ["administrative.locality", "labels.text.fill", [token("--color-map-locality")]],
  ["administrative.neighborhood", "labels.text.fill", [token("--color-map-area")]],
  ["poi", "all", [off]],
  ["poi.park", "geometry.fill", [{ visibility: "on" }, token("--color-map-park")]],
  ["road", "geometry.fill", [token("--color-map-road")]],
  ["road", "geometry.stroke", [token("--color-map-road-edge"), { weight: 0.6 }]],
  ["road", "labels.text.fill", [token("--color-map-area")]],
  ["road", "labels.text.stroke", [token("--color-map-label-stroke"), { weight: 3 }]],
  ["road.highway", "geometry.fill", [token("--color-map-highway")]],
  ["road.highway", "geometry.stroke", [token("--color-map-highway-edge"), { weight: 0.8 }]],
  ["road.arterial", "geometry.fill", [token("--color-map-road")]],
  ["road.local", "geometry.fill", [token("--color-map-road-local")]],
  ["road.local", "geometry.stroke", [off]],
  ["road.local", "labels", [{ visibility: "simplified" }]],
  ["transit", "all", [off]],
  ["water", "geometry.fill", [token("--color-map-water")]],
  ["water", "labels.text.fill", [token("--color-map-water-ink")]],
  ["water", "labels.text.stroke", [token("--color-map-water"), { weight: 2 }]],
];

/** Reads one custom property of the page's root as the shown theme has it (`getComputedStyle`), trimmed. */
export type ReadToken = (name: string) => string;

export const readRootToken: ReadToken = (name) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/**
 * A map token the stylesheet does not define, or not as a hex colour: the base map is not drawn with a guessed
 * colour.
 */
export class MissingMapToken extends Error {
  override readonly name = "MissingMapToken";
}

/**
 * The value of one token as `#rrggbb`, the form Google documents for a `color` styler. The built stylesheet is
 * minified, so a six-digit value can reach the page in its three-digit form, which is written out in full. Anything else (empty, a
 * name, a function) throws `MissingMapToken`, never a default colour.
 */
export function mapToken(read: ReadToken, name: string): string {
  const value = read(name).toLowerCase();
  if (/^#[0-9a-f]{6}$/u.test(value)) return value;
  if (/^#[0-9a-f]{3}$/u.test(value)) return `#${value.slice(1).replaceAll(/./gu, "$&$&")}`;
  throw new MissingMapToken(name);
}

/** The styler array of the shown theme, every colour read from its token now. */
export function resolveMapStyle(read: ReadToken): MapStyleRule[] {
  return MAP_STYLE_RULES.map(([featureType, elementType, stylers]) => ({
    featureType,
    elementType,
    stylers: stylers.map((styler) =>
      "token" in styler ? { color: mapToken(read, styler.token) } : { ...styler },
    ),
  }));
}
