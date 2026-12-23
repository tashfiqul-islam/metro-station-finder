import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  OG_IMAGE_PATH,
  ORIGIN_TOKEN,
  SITE_ORIGIN,
  siteOriginPlugin,
  withSiteOrigin,
} from "./site-origin.ts";

/**
 * METRO-122: the canonical link, `og:url` and `og:image` come from one constant. `index.html` is static, so it
 * holds a token that `siteOriginPlugin` replaces (registered in the Vite config: `vite-config.test.ts`); these tests
 * read the template and the result. The shipped page is checked in `e2e/brand-assets.e2e.ts`.
 */
const template = readFileSync(join(import.meta.dir, "..", "..", "apps/web/index.html"), "utf8");
const built = withSiteOrigin(template);

const meta = (property: string) =>
  new RegExp(`<meta\\s+(?:property|name)="${property}"\\s+content="([^"]*)"`, "u").exec(built)?.[1];

test("METRO-122 the origin is the owner's https apex, and the plugin replaces every token and nothing else, first", () => {
  expect(SITE_ORIGIN).toBe("https://metro-station-finder.com");
  expect(new URL(SITE_ORIGIN).origin).toBe(SITE_ORIGIN);
  expect(withSiteOrigin(`a ${ORIGIN_TOKEN}/x b ${ORIGIN_TOKEN}/`)).toBe(
    `a ${SITE_ORIGIN}/x b ${SITE_ORIGIN}/`,
  );
  expect(withSiteOrigin("no token")).toBe("no token");
  const plugin = siteOriginPlugin();
  expect(plugin.name).toBe("metro-site-origin");
  expect(plugin.transformIndexHtml.order).toBe("pre");
  expect(plugin.transformIndexHtml.handler(`${ORIGIN_TOKEN}/`)).toBe(`${SITE_ORIGIN}/`);
});

test("METRO-122 the template writes no origin of its own, and canonical, og:url and og:image share the constant", () => {
  expect(template).not.toMatch(/https?:\/\//u);
  expect(template.match(/%SITE_ORIGIN%/gu)).toHaveLength(3);
  expect(built).toContain(`<link rel="canonical" href="${SITE_ORIGIN}/" />`);
  expect(meta("og:url")).toBe(`${SITE_ORIGIN}/`);
  expect(meta("og:image")).toBe(`${SITE_ORIGIN}${OG_IMAGE_PATH}`);
  expect(OG_IMAGE_PATH).toBe("/og/og-default.png");
  expect(built).not.toMatch(/%[A-Z_]+%|example\.(?:com|org)|placeholder|your-domain|TODO|TBD/iu);
});

test("METRO-122 the image is declared as a 1200 x 630 PNG with the approved alt text, for Open Graph and X", () => {
  const alt =
    "Metro Station Finder logo above the headline 'Find your nearest Dhaka MRT Line 6 station' and the line 'Stations and fares work offline.', beside a 3D map where a teal-to-blue metro line crosses a tilted grid and the logo floats like a pin above the nearest station.";
  expect(meta("og:image:width")).toBe("1200");
  expect(meta("og:image:height")).toBe("630");
  expect(meta("og:image:type")).toBe("image/png");
  expect(meta("og:image:alt")).toBe(alt);
  expect(meta("twitter:image:alt")).toBe(alt);
  expect(meta("twitter:card")).toBe("summary_large_image");
  expect(meta("og:type")).toBe("website");
  expect(meta("og:title")).toBe("Metro Station Finder");
  expect(meta("og:description")).toBe(meta("description"));
  // The offline sentence is not repeated in the head beyond the image's alt text.
  expect(built.replaceAll(alt, "")).not.toMatch(/offline/iu);
});

test("planning#348 m4 robots.txt points at the sitemap at the one origin", () => {
  const robots = readFileSync(
    join(import.meta.dir, "..", "..", "apps/web/public/robots.txt"),
    "utf8",
  );
  expect(robots.split("\n").filter((line) => line.startsWith("Sitemap:"))).toEqual([
    `Sitemap: ${SITE_ORIGIN}/sitemap.xml`,
  ]);
});
