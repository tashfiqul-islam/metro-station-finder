# Brand and install assets

The logo, the favicons, the app icons, the share image, the screenshots and the web app manifest.

| What                                                                | Path               | Shipped to users |
| ------------------------------------------------------------------- | ------------------ | ---------------- |
| SVG masters (mark, wordmark, lockups, tiles) and `assets.lock.json` | `apps/web/brand/`  | no               |
| Generated icons, share image, screenshots and manifest              | `apps/web/public/` | yes              |

The lock holds the SHA-256 of every master and output. `scripts/build/brand-assets.test.ts` fails on a master edited without new outputs, a swapped icon, a missing or extra file in `public/`, a wrong size or a file over its cap.

## Change an asset

1. Edit the SVG master in `apps/web/brand/`. The wordmark is outlined paths, so no font is needed.
2. Export each affected output with any SVG renderer, for example Playwright's `page.screenshot` with `omitBackground`: icons 192 and 512, apple-touch 180, share image 1200 x 630, and `favicon.ico` with 16, 32 and 48 as PNG from `mark-micro.svg` and `mark-small.svg`.
3. Reduce the share image to 256 colours, for example with Pillow's `quantize(colors=256, method=Image.Quantize.MEDIANCUT)` saved with `optimize=True`. Compare it by eye with the full-colour render.
4. Run `bun scripts/build/brand-lock.ts --write` and commit the masters, outputs and lock together. A new output also needs a row in `OUTPUTS` (`brand-lock.ts`) and a size cap in the test.

**Screenshots** come from a served build (`bun run build`, then `bun run --cwd apps/web preview`) at 390 x 844 and 1280 x 800. Take new ones after a visible change to Route and fare. Privacy rules, checked in review:

- Show only `/fare?from=uttara-north&to=motijheel`, a trip named by station ids.
- Block every request that leaves the app's origin, so nothing reaches Google and no Google map appears. Block service workers.
- Use no position, no geolocation permission and no place text.
- Use the light theme with reduced motion.

## Head and manifest

- The two `theme-color` tags in `index.html` are the page background (`--color-bg`) in light and dark. A chosen theme sets both, before first paint in `theme-boot.js` and on change in `src/theme/theme.ts`.
- The manifest colours are the brand teal `#0B7A84` and the splash background `#F2F6F6`. They differ from the tags on purpose: they style the installed app, and a static file cannot follow the chosen theme.
- Each icon has one purpose: `any`, `maskable` (the mark stays inside the central 80 percent) or `monochrome`.
- Chrome's install dialog needs one `narrow` and one `wide` screenshot, as PNG or JPEG, each side 320 to 3840 px and the long side at most 2.3 times the short one.
- The only offline claim is "Stations and fares work offline."
- The canonical link and the share URLs get the site's origin at build time from `scripts/build/site-origin.ts`. Check the share image as the [deploy runbook](../runbooks/deploy-runbook.md#domain-and-redirect) says.

## Provenance and licences

- The logo and share image are the owner's own design, made for this project. They contain no third-party icons or images. The [MIT license](../../LICENSE) covers the code, not the name or logo.
- The wordmark and the share image text are outlined from Hanken Grotesk (SIL Open Font License 1.1). The licence text ships in `apps/web/public/licenses.txt`.
- `og-default.svg` carries a C2PA content credential that the file transfer added. It does not change the picture. Whether to keep it is the owner's choice.
