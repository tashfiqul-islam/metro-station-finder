<!--
  Style notes (planning#283). Section headings are plain text, not image bands, so GitHub's outline menu lists
  every section. The badges and the nav row are Markdown inside a centred <div>, so the links gate checks them;
  the gate reads Markdown links only, so the HTML src and srcset paths below were checked by hand. The hero banner is the owner's artwork in docs/assets/readme/
  (readme-banner-light.svg and readme-banner-dark.svg, planning#288), used as it is; its alt text repeats the
  SVG title, and the text it shows (name, tagline, offline line) is not repeated below it. The How it works
  diagram and the divider are hand-written SVGs in docs/assets/readme/, drawn with the brand tokens of
  apps/web/src/styles/tokens.css; edit them by hand, there is no generator. Each <picture>
  follows the reader's colour scheme, and its <img> is the light file and carries the alt text. Decorative
  images have alt="". Badges are live and there are at most three. One alert only.
-->

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/readme-banner-dark.svg">
    <img alt="Metro Station Finder: find your nearest Dhaka MRT Line 6 station. Stations and fares work offline." src="docs/assets/readme/readme-banner-light.svg">
  </picture>
</p>

<p align="center">
  A web app for the 16 stations of Line 6: the station closest to you, the walk there,<br>
  the fare between any two stations, and the line itself.
</p>

<div align="center">

[![Quality workflow status on main](https://github.com/tashfiqul-islam/metro-station-finder/actions/workflows/quality.yml/badge.svg?branch=main)](https://github.com/tashfiqul-islam/metro-station-finder/actions/workflows/quality.yml)
[![CodeQL workflow status on main](https://github.com/tashfiqul-islam/metro-station-finder/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/tashfiqul-islam/metro-station-finder/actions/workflows/codeql.yml)
[![License: MIT](https://img.shields.io/github/license/tashfiqul-islam/metro-station-finder?style=flat&labelColor=2c333b&color=0B7A84)](LICENSE)

**[What it does](#what-it-does)** · [How it works](#how-it-works) · [Run it locally](#run-it-locally) ·
[Architecture](ARCHITECTURE.md) · [Docs](#docs) · [History](#history)

</div>

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/divider-dark.svg"><img alt="" src="docs/assets/readme/divider-light.svg"></picture></p>

> [!NOTE]
> **Not deployed yet.** There is no public address to try the app at. [Run it locally](#run-it-locally) to see it
> as it stands on `main`.

## What it does

- **Nearest station.** Search for a place or press **Use my location**, and the app names the closest Line 6
  station and shows the walk there.
- **Fare between two stations.** Pick a From and a To station and read the fare in taka.
- **The whole line.** The Line screen lists all 16 stations, and each station has its own page.
- **Yours to set.** Light, dark or your system's theme, and a slower walking pace if you want one.

Station and fare data live in the app, versioned. Every fare matches the DTCA fare notice of 8 September 2022 (all
256 cells of the fare table), and every station position agrees with OpenStreetMap and Wikidata to within 150 m. The
sources and checks are in [the data evidence](docs/evidence/dhaka-mrt-line-6.md).

## How it works

Everything that answers your question runs in your browser. Google Maps Platform is called straight from the page,
and only when you first use something that needs it. One Cloudflare Worker serves the app and never sees where you
are ([ADR-0009](docs/adr/0009-maps-provider-design.md)).

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/how-it-works-dark.svg">
    <img alt="How it works. Your browser runs the app and @metro/core, which holds the 16 stations, the fare table and the nearest-station rule; stations and fares work offline. Your position and place searches go from the browser to Google Maps Platform (Maps, Places and Routes) only. The Cloudflare Worker, built with Hono, sends the app's files and receives web-vitals measurements at POST /api/vitals; your position never reaches it." src="docs/assets/readme/how-it-works-light.svg" width="880">
  </picture>
</p>

Your position is asked for only when you press **Use my location**. It goes to Google to plan the walk, and it is
never stored, logged, put in a URL or sent to the Worker. Without a Maps key nothing loads from Google: the app
draws a schematic map of the line, and stations and fares still work.

| Package              | Role                                                                                                               |
| -------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `apps/web`           | React 19 single-page app built with Vite 8: the screens, the Google Maps adapter, the theme and the offline worker |
| `apps/api`           | The Cloudflare Worker, written with Hono 5: the app's files, security headers and `POST /api/vitals`               |
| `packages/core`      | `@metro/core`: stations, fares and distance, with no dependencies and no I/O                                       |
| `packages/contracts` | `@metro/contracts`: Valibot schemas for everything that crosses the network                                        |

[Architecture →](ARCHITECTURE.md) · [Decisions →](docs/adr/) · [Glossary →](docs/product/glossary.md)

## Run it locally

You need [mise](https://mise.jdx.dev/) and [Bun](https://bun.sh/) on your `PATH`. mise installs the toolchain
pinned in `mise.toml` and `mise.lock`: Bun 1.4.5, Node 26.15.0 and the check tools.

```sh
bun run setup                  # once per checkout: locked tools, frozen dependencies, git hooks
mise exec -- bun run dev       # the app and the Worker together on http://127.0.0.1:5173
mise exec -- bun run check     # the full gate, the definition of done
```

`bun run setup` runs `mise install --locked`, `mise exec -- bun run bootstrap` and `mise exec -- hk install --mise`
in order and stops at the first failure. No Cloudflare account or secret is needed to run or check the app.

<details>
<summary><b>Google Maps in local development</b></summary>

The app runs without a key; place search, the walk and the Google base map are then unavailable. To try them, put
a browser key, restricted by HTTP referrer to your local address, in `VITE_GOOGLE_MAPS_API_KEY` in a git-ignored
`.env` file at the repository root. Never commit a key or paste one into an issue.
[Local workspace](docs/development.md) has every command; [ADR-0009](docs/adr/0009-maps-provider-design.md) has the key restrictions and quotas.

</details>

## Docs

The documents live in `docs/`, grouped by what you want to do. [The docs map](docs/README.md) lists every one.

| The product                                                | How it is built                        | Working on it                                 |
| ---------------------------------------------------------- | -------------------------------------- | --------------------------------------------- |
| [Glossary](docs/product/glossary.md)                       | [Architecture](ARCHITECTURE.md)        | [Contributing](CONTRIBUTING.md)               |
| [Station and fare data](docs/evidence/dhaka-mrt-line-6.md) | [Decisions](docs/adr/)                 | [Local workspace](docs/development.md)        |
| [Feature parity](docs/product/feature-parity.md)           | [Specifications](docs/specifications/) | [Quality gates](docs/agents/quality-gates.md) |
| [Brand and install assets](docs/product/brand.md)          | [Security policy](SECURITY.md)         | [Agent guide](AGENTS.md)                      |

## License

The code is released under the [MIT license](LICENSE).

## History

This rebuild started with its own Git history and shares no commits with the earlier site. That 2024 Next.js app
is archived on the protected branch `legacy-master` (`af903d7`) as evidence of old behaviour only
([ADR-0008](docs/adr/0008-default-branch-switch.md)); never merge it, or anything descended from it, into `main`.

<br>

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/divider-dark.svg"><img alt="" src="docs/assets/readme/divider-light.svg"></picture>
  <br>
  <sub>An independent project. Not affiliated with or endorsed by Dhaka Mass Transit Company Limited (DMTCL) or Google.</sub>
</p>
