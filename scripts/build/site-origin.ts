/**
 * The public origin of the site, named only here. `apps/web/index.html` is static, so it carries `%SITE_ORIGIN%` where
 * a tag needs an absolute URL, and the Vite plugin below fills it in.
 */
export const SITE_ORIGIN = "https://metro-station-finder.com";

/** Where the share image is served from. */
export const OG_IMAGE_PATH = "/og/og-default.png";

/** The marker `index.html` uses for the origin. */
export const ORIGIN_TOKEN = "%SITE_ORIGIN%";

/** The page with every origin token replaced. A replacer function keeps any dollar sign in the origin literal. */
export const withSiteOrigin = (html: string): string =>
  html.replaceAll(ORIGIN_TOKEN, () => SITE_ORIGIN);

/** Vite plugin: replaces the token before Vite's own HTML processing, in build and in dev. */
export function siteOriginPlugin() {
  return {
    name: "metro-site-origin",
    transformIndexHtml: { order: "pre" as const, handler: withSiteOrigin },
  };
}
