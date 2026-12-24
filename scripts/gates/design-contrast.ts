/**
 * METRO-105 (ADR-0021): WCAG contrast of the design tokens in both themes. `PAIRS` is the design handoff's
 * accessibility table (81 rows less three removed notice-title rows, planning#272). A translucent surface is
 * composited over every backdrop it can sit on and the lowest ratio counts: `glass` over the map background and
 * the page; `raised`, `muted`, `muted-2` and `accent-soft` over the card, the page and the glass panel.
 */

/** Red, green, blue (0 to 255) and alpha (0 to 1). */
export type Rgba = readonly [number, number, number, number];
export type Tokens = Readonly<Record<string, string>>;

export function parseColor(text: string): Rgba {
  const value = text.trim();
  const hex = /^#([0-9a-f]{6})$/iu.exec(value);
  if (hex?.[1] !== undefined) {
    const digits = hex[1];
    const pair = (at: number): number => Number.parseInt(digits.slice(at, at + 2), 16);
    return [pair(0), pair(2), pair(4), 1];
  }
  const rgb = /^rgb\((\d+) (\d+) (\d+)(?: \/ ([\d.]+))?\)$/u.exec(value);
  if (rgb !== null) {
    return [
      Number(rgb[1]),
      Number(rgb[2]),
      Number(rgb[3]),
      rgb[4] === undefined ? 1 : Number(rgb[4]),
    ];
  }
  throw new Error(`not a colour this check understands: ${value}`);
}

/** `top` painted over an opaque `bottom`. */
export function composite(top: Rgba, bottom: Rgba): Rgba {
  const mix = (at: 0 | 1 | 2): number => top[at] * top[3] + bottom[at] * (1 - top[3]);
  return [mix(0), mix(1), mix(2), 1];
}

const channel = (value: number): number => {
  const unit = value / 255;
  return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
};

/** Relative luminance (WCAG 2.2, sRGB). */
export function luminance(color: Rgba): number {
  return 0.2126 * channel(color[0]) + 0.7152 * channel(color[1]) + 0.0722 * channel(color[2]);
}

export function contrastRatio(a: Rgba, b: Rgba): number {
  const first = luminance(a);
  const second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

/** The text between the braces of the first rule that starts with `selector`, or null. */
function ruleBody(css: string, selector: string): string | null {
  const start = css.indexOf(selector);
  if (start === -1) return null;
  const open = css.indexOf("{", start);
  let depth = 0;
  for (let at = open; at < css.length; at += 1) {
    if (css[at] === "{") depth += 1;
    if (css[at] === "}") {
      depth -= 1;
      if (depth === 0) return css.slice(open + 1, at);
    }
  }
  return null;
}

function declarations(body: string | null): Tokens {
  return Object.fromEntries(
    [...(body ?? "").matchAll(/(--[\w-]+)\s*:\s*([^;]+);/gu)].map((match) => [
      match[1] ?? "",
      (match[2] ?? "").replaceAll(/\s+/gu, " ").trim(),
    ]),
  );
}

export interface ThemeTokens {
  readonly light: Tokens;
  /** Light tokens with the dark overrides applied. */
  readonly dark: Tokens;
  /** The overrides the OS preference applies when `data-theme` is unset; must equal the dark overrides. */
  readonly darkOverrides: Tokens;
  readonly fallbackOverrides: Tokens;
}

/** The three theme blocks of one token file. */
function extractOne(css: string): Omit<ThemeTokens, "dark"> {
  const light = declarations(ruleBody(css, ":root {"));
  const darkOverrides = declarations(ruleBody(css, ':root[data-theme="dark"]'));
  const media = ruleBody(css, "@media (prefers-color-scheme: dark)");
  const fallbackOverrides = declarations(
    media === null ? null : ruleBody(media, ":root:not([data-theme])"),
  );
  return { light, darkOverrides, fallbackOverrides };
}

/**
 * The tokens of one or more token files (`tokens.css` and the files that hold the feedback and map colours),
 * merged: each file has the same three theme blocks.
 */
export function extractTokens(css: string, ...more: readonly string[]): ThemeTokens {
  const parts = [css, ...more].map(extractOne);
  const merge = (pick: (part: Omit<ThemeTokens, "dark">) => Tokens): Tokens =>
    Object.fromEntries(parts.flatMap((part) => Object.entries(pick(part))));
  const light = merge((part) => part.light);
  const darkOverrides = merge((part) => part.darkOverrides);
  return {
    light,
    dark: { ...light, ...darkOverrides },
    darkOverrides,
    fallbackOverrides: merge((part) => part.fallbackOverrides),
  };
}

export interface ReducedTransparency {
  /** The selectors of the `prefers-reduced-transparency` rule, trimmed. */
  readonly selectors: readonly string[];
  readonly overrides: Tokens;
  /** The rule comes after every theme block, so equal specificity resolves in its favour. */
  readonly lastInFile: boolean;
}

/** The `@media (prefers-reduced-transparency: reduce)` rule of `tokens.css`; empty when it is absent. */
export function extractReducedTransparency(css: string): ReducedTransparency {
  const marker = "@media (prefers-reduced-transparency: reduce)";
  const media = ruleBody(css, marker);
  const inner = media ?? "";
  const open = inner.indexOf("{");
  const selectorText = open === -1 ? "" : inner.slice(0, open);
  // Text after the rule: no theme block may follow it (the rule's own selector list is inside `inner`).
  const after = media === null ? "" : css.slice(css.indexOf(marker) + marker.length + inner.length);
  const themeAfter =
    after.includes(':root[data-theme="dark"]') || after.includes(":root:not([data-theme])");
  return {
    selectors: selectorText
      .split(",")
      .map((selector) => selector.trim())
      .filter((selector) => selector !== ""),
    overrides: declarations(open === -1 ? null : inner.slice(open + 1)),
    lastInFile: media !== null && !themeAfter,
  };
}

/** The tokens as the browser computes them under reduced transparency: `var(--x)` overrides are resolved. */
export function withReducedTransparency(tokens: Tokens, overrides: Tokens): Tokens {
  const resolved = Object.entries(overrides).map(([name, value]) => {
    const reference = /^var\((--[\w-]+)\)$/u.exec(value)?.[1];
    return [name, reference === undefined ? value : (tokens[reference] ?? value)] as const;
  });
  return { ...tokens, ...Object.fromEntries(resolved) };
}

const BACKDROPS = ["map-bg", "bg"] as const;
const ON_PANEL = ["raised", "muted", "muted-2", "accent-soft"] as const;

const colorOf = (tokens: Tokens, name: string): Rgba => {
  const value = tokens[`--color-${name}`];
  if (value === undefined) throw new Error(`missing token --color-${name}`);
  return parseColor(value);
};

/** Every opaque colour the token can appear as on screen (see the file comment). */
export function surfaces(tokens: Tokens, name: string): Rgba[] {
  // "a on b": token a painted over every surface b can be (rev 2 and 3 rows, e.g. "accent-soft on raised on glass-thick",
  // "muted on glass-thick", "glass-thick on accent"); chains read right to left.
  const split = name.indexOf(" on ");
  if (split !== -1) {
    const top = colorOf(tokens, name.slice(0, split));
    return surfaces(tokens, name.slice(split + 4)).map((base) => composite(top, base));
  }
  const color = colorOf(tokens, name);
  if (color[3] === 1) return [color];
  const backdrops = BACKDROPS.map((backdrop) => colorOf(tokens, backdrop));
  if (!(ON_PANEL as readonly string[]).includes(name))
    return backdrops.map((backdrop) => composite(color, backdrop));
  const panel = backdrops.map((backdrop) => composite(colorOf(tokens, "glass"), backdrop));
  return [...panel, colorOf(tokens, "card"), colorOf(tokens, "bg")].map((base) =>
    composite(color, base),
  );
}

export type PairRow = readonly [
  kind: "text" | "non-text",
  use: string,
  fg: string,
  bg: string,
  need: number,
];

export interface PairResult {
  readonly use: string;
  readonly fg: string;
  readonly bg: string;
  readonly need: number;
  readonly ratio: number;
  readonly pass: boolean;
}

export function evaluatePairs(tokens: Tokens, pairs: readonly PairRow[] = PAIRS): PairResult[] {
  return pairs.map(([, use, fg, bg, need]) => {
    const foreground = colorOf(tokens, fg);
    const ratio = Math.min(
      ...surfaces(tokens, bg).map((background) =>
        contrastRatio(
          foreground[3] === 1 ? foreground : composite(foreground, background),
          background,
        ),
      ),
    );
    return { use, fg, bg, need, ratio, pass: ratio >= need };
  });
}

const text = (use: string, fg: string, bg: string): PairRow => ["text", use, fg, bg, 4.5];
const nonText = (use: string, fg: string, bg: string): PairRow => ["non-text", use, fg, bg, 3];

/** The handoff table: rows 0 to 49 are revision 1, the rest revisions 2 and 3 (METRO-157). */
export const PAIRS: readonly PairRow[] = [
  text("Body text on page", "fg", "bg"),
  text("Body text on card / ticket", "fg", "card"),
  text("Body text on glass panel (over map)", "fg", "glass"),
  text("Body text on raised card in panel", "fg", "raised"),
  text("Secondary text on page", "muted-fg", "bg"),
  text("Secondary text / placeholder on card", "muted-fg", "card"),
  text("Secondary text on glass panel", "muted-fg", "glass"),
  text("Secondary text on raised card", "muted-fg", "raised"),
  text("Inactive tab / hint on muted surface", "muted-fg", "muted"),
  text("Tag text on muted-2", "muted-fg", "muted-2"),
  text("Selected option text on muted", "fg", "muted"),
  text("Eyebrow (accent text) on glass panel", "accent", "glass"),
  text("Eyebrow (accent text) on raised card", "accent", "raised"),
  text("Accent text on page", "accent", "bg"),
  [
    "text",
    "Heading gradient end (accent-2) on glass (large text (30–40px bold))",
    "accent-2",
    "glass",
    3,
  ],
  text("Button label on accent", "on-accent", "accent"),
  text(
    'Label on gradient end (accent-2): location tile, active tab, "To" flag',
    "on-accent",
    "accent-2",
  ),
  text("Primary hover: label on accent-hover", "on-accent", "accent-hover"),
  text("Chip text on accent-soft", "on-soft", "accent-soft"),
  text("Notice text on info fill", "fg", "info-soft"),
  text("Notice text on ok fill", "fg", "ok-soft"),
  text("Notice title (warn) on warn fill", "warn-ink", "warn-soft"),
  text("Notice text on warn fill", "fg", "warn-soft"),
  text("Notice text on bad fill", "fg", "bad-soft"),
  text("Toast text on inverse", "on-inverse", "inverse"),
  text('Toast "Undo" on inverse', "accent-inverse", "inverse"),
  text("Map station label on map background (plus a 3.5u halo in map-bg)", "map-label", "map-bg"),
  text("Map pill label (halo colour on label colour)", "map-halo", "map-label"),
  text('"From" scrub flag: page bg on fg', "bg", "fg"),
  nonText("Focus ring on page", "focus", "bg"),
  nonText("Focus ring on glass panel", "focus", "glass"),
  nonText("Focus ring on card", "focus", "card"),
  nonText("Field and radio boundary (ctl-line) on card", "ctl-line", "card"),
  nonText("Map line start on map background", "mark-a", "map-bg"),
  nonText("Map line end on map background", "mark-b", "map-bg"),
  nonText("Station pin ring on map background", "map-pin-ring", "map-bg"),
  nonText("Highlighted pin (label colour) on map background", "map-label", "map-bg"),
  nonText("Roundel ring start / end on card", "accent", "card"),
  nonText("Roundel ring end on card", "accent-2", "card"),
  nonText("Active tab pill (accent-2 end) on glass", "accent-2", "glass"),
  nonText("Selected theme card ring (accent) on glass", "accent", "glass"),
  nonText("Scrub handle ring on muted", "accent", "muted"),
  nonText("Notice icon chip (info) on info fill", "info", "info-soft"),
  nonText("Notice icon chip (ok) on ok fill", "ok", "ok-soft"),
  nonText("Notice icon chip (warn) on warn fill", "warn", "warn-soft"),
  nonText("Notice icon chip (bad) on bad fill", "bad", "bad-soft"),
  nonText("Notice icon glyph on chip", "warn-fg", "warn"),
  nonText("Toast close icon on inverse", "on-inverse-2", "inverse"),
  nonText("Toast chip on inverse", "accent-inverse", "inverse"),
  nonText("Mark station ring on page", "mark-station", "bg"),
  text("Open in Google Maps label", "on-accent", "accent"),
  text("Result insight on result card", "fg", "raised"),
  text('Insight link ("Switch to …")', "accent", "raised"),
  text("Compared: station name on selected row", "fg", "accent-soft on raised on glass-thick"),
  text("Compared: meta on selected row", "muted-fg", "accent-soft on raised on glass-thick"),
  text("Compared and step meta on card", "muted-fg", "raised"),
  text("Step text on card", "fg", "raised"),
  nonText("Search: locate glyph on its chip", "on-soft", "accent-soft on card"),
  nonText("Search field outline, panel over map background", "ctl-line", "glass-thick"),
  nonText(
    "Search field outline, panel over a white road tile",
    "ctl-line",
    "glass-thick on map-road",
  ),
  nonText("Search field outline, panel over the metro line", "ctl-line", "glass-thick on accent"),
  nonText(
    "Search field outline, panel over route ink or a light map label",
    "ctl-line",
    "glass-thick on fg",
  ),
  text("Trip options: unselected label", "muted-fg", "muted on glass-thick"),
  text("Trip options: selected label", "fg", "thumb on muted on glass-thick"),
  text("Palette: option label", "fg", "pop"),
  text("Palette: hint, group label", "muted-fg", "pop"),
  text("Palette: option label on active row", "fg", "accent-soft on pop"),
  text("Palette: hint on active row", "muted-fg", "accent-soft on pop"),
  text("Palette: footer hints", "muted-fg", "muted on pop"),
  nonText("Palette: active icon chip glyph", "on-accent", "accent"),
  text("Map: alternative station time label", "map-label", "map-pin"),
  text("Map: chosen station time label", "map-halo", "map-label"),
  nonText("Map: route on map background", "map-walk", "map-bg"),
  nonText("Map: route over a road", "map-walk", "map-road"),
  nonText("Map: route on its casing", "map-walk", "map-casing"),
  text("Map: time label on the route", "on-accent", "map-walk"),
  text("Map: Google place labels (style array)", "map-area", "map-bg"),
  text("Map: Google water labels (style array)", "map-water-ink", "map-water"),
  text("Line card: value", "fg", "raised"),
  text("Line card: label", "muted-fg", "raised"),
];

/**
 * The Google base map's label colours (planning#197): `map-locality` and `map-area` text on the surfaces the style
 * array draws them on, with a `map-label-stroke` halo. Not in the handoff's table.
 */
export const BASE_MAP_PAIRS: readonly PairRow[] = [
  ...[
    "map-bg",
    "map-land-built",
    "map-land-natural",
    "map-road",
    "map-highway",
    "map-label-stroke",
  ].map((bg) => text(`Base map: locality label on ${bg}`, "map-locality", bg)),
  ...[
    "map-land-built",
    "map-land-natural",
    "map-road",
    "map-road-local",
    "map-highway",
    "map-park",
    "map-label-stroke",
  ].map((bg) => text(`Base map: place and road label on ${bg}`, "map-area", bg)),
];
