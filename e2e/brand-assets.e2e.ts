import { readFileSync } from "node:fs";
import { join } from "node:path";

import { OG_IMAGE_PATH, SITE_ORIGIN } from "../scripts/build/site-origin";
import { firstVisitFiles, parseManifest } from "../scripts/gates/bundle-budget";
import { isRecord } from "../scripts/lib/guards";
import { expect, test } from "./fixtures";
import { installMapsStub } from "./maps-stub";

/** Brand and install assets, served by the built app. The files are committed and hash-locked (docs/product/brand.md). */
const root = process.cwd();
const publicFile = (path: string): Buffer => readFileSync(join(root, "apps/web/public", path));

const TYPES: Record<string, RegExp> = {
  "/manifest.webmanifest": /^application\/manifest\+json|^application\/json/u,
  "/favicon.svg": /^image\/svg\+xml/u,
  "/favicon.ico": /^image\/(x-icon|vnd\.microsoft\.icon)/u,
  "/apple-touch-icon.png": /^image\/png/u,
  "/icons/icon-192.png": /^image\/png/u,
  "/icons/icon-512.png": /^image\/png/u,
  "/icons/icon-maskable-192.png": /^image\/png/u,
  "/icons/icon-maskable-512.png": /^image\/png/u,
  "/icons/icon-monochrome-512.png": /^image\/png/u,
  "/og/og-default.png": /^image\/png/u,
  "/screenshots/fare-narrow.png": /^image\/png/u,
  "/screenshots/fare-wide.png": /^image\/png/u,
  "/robots.txt": /^text\/plain/u,
};

test.describe("brand assets", () => {
  test("Each asset is served as the real file, with its type and no immutable caching", async ({
    request,
  }) => {
    for (const [path, type] of Object.entries(TYPES)) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(200);
      expect(response.headers()["content-type"], path).toMatch(type);
      // Unhashed names must revalidate: the immutable rule is for /assets/* only.
      expect(response.headers()["cache-control"] ?? "", path).not.toContain("immutable");
      expect(response.headers()["x-content-type-options"], path).toBe("nosniff");
      // A page served in place of a missing file has other bytes.
      expect(Buffer.compare(await response.body(), publicFile(path.slice(1))), path).toBe(0);
    }
  });

  test("Every manifest file is served, and the shipped HTML links the icons and manifest", async ({
    request,
  }) => {
    const manifest: unknown = await (await request.get("/manifest.webmanifest")).json();
    const sources = isRecord(manifest)
      ? [manifest["icons"], manifest["screenshots"]].flatMap((list) =>
          Array.isArray(list) ? list.filter(isRecord).map((entry) => String(entry["src"])) : [],
        )
      : [];
    // Five icons and two screenshots.
    expect(sources).toHaveLength(7);
    for (const src of sources) {
      expect((await request.get(src)).status(), src).toBe(200);
    }
    const html = await (await request.get("/")).text();
    for (const href of [
      "/favicon.ico",
      "/favicon.svg",
      "/apple-touch-icon.png",
      "/manifest.webmanifest",
    ]) {
      expect(html, href).toContain(`href="${href}"`);
    }
    expect(html.match(/name="theme-color"/gu)).toHaveLength(2);
  });

  test("The shipped HTML has the canonical link, og:url and og:image on one origin, with no token left", async ({
    request,
  }) => {
    const html = await (await request.get("/")).text();
    expect(html).not.toContain("%SITE_ORIGIN%");
    expect(html).toContain(`<link rel="canonical" href="${SITE_ORIGIN}/" />`);
    expect(html).toContain(`<meta property="og:url" content="${SITE_ORIGIN}/" />`);
    expect(html).toContain(`<meta property="og:image" content="${SITE_ORIGIN}${OG_IMAGE_PATH}" />`);
  });

  test("The browser draws favicon.svg, whose inline style the page's CSP allows", async ({
    page,
  }) => {
    await installMapsStub(page);
    await page.goto("/");
    const painted = await page.evaluate(async () => {
      const image = new Image();
      image.src = "/favicon.svg";
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = 64;
      canvas.height = 64;
      const context = canvas.getContext("2d");
      if (context === null) return -1;
      context.drawImage(image, 0, 0, 64, 64);
      const { data } = context.getImageData(0, 0, 64, 64);
      let opaque = 0;
      for (let index = 3; index < data.length; index += 4)
        if ((data[index] ?? 0) > 128) opaque += 1;
      return opaque;
    });
    // The mark's line and ring cover a few hundred of the 4096 pixels; blank or a failed style is near 0.
    expect(painted).toBeGreaterThan(300);
  });

  test("No image, icon or manifest file is part of the first-visit bundle set", () => {
    const manifest = parseManifest(
      readFileSync(join(root, "apps/web/dist/client/.vite/manifest.json"), "utf8"),
    );
    expect(manifest).not.toBeNull();
    const files = [...(firstVisitFiles(manifest ?? new Map()) ?? [])];
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((file) => !/\.(js|css)$/u.test(file))).toEqual([]);
  });
});
