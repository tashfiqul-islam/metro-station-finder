<!--
  Style notes (planning#283). Section headings are plain text, not image bands, so GitHub's outline menu lists
  every section. The badges and the nav row are Markdown inside a centred <div>, so the links gate checks them;
  the gate reads Markdown links only, so the HTML src and srcset paths below were checked by hand. The hero banner is the owner's artwork in docs/assets/readme/
  (readme-banner-light.svg and readme-banner-dark.svg, planning#288), used as it is; its alt text repeats the
  SVG title, and the text it shows (name, tagline, offline line) is not repeated below it. The How it works
  diagram and the divider are hand-written SVGs in docs/assets/readme/, drawn with the brand tokens of
  apps/web/src/styles/tokens.css; edit them by hand, there is no generator. Each <picture>
  follows the reader's colour scheme, and its <img> is the light file and carries the alt text. Decorative
  images have alt="". Header badges are live and meaningful, at most four (the owner's ghostframe README is the
  precedent). The Tech stack badges read their versions live from package.json and mise.toml on main, so they
  never drift. The Tech stack is an HTML table (planning#284): a Markdown table of badges gets padded by oxfmt to
  about 1,300 characters a row. Its links are all external, so the links gate has nothing to check there. One
  alert only.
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
[![OpenSSF Best Practices badge level](https://www.bestpractices.dev/projects/18220/badge)](https://www.bestpractices.dev/projects/18220)
[![License: MIT](https://img.shields.io/github/license/tashfiqul-islam/metro-station-finder?style=flat&labelColor=2c333b&color=0B7A84)](LICENSE)

**[What it does](#what-it-does)** · [How it works](#how-it-works) · [Tech stack](#tech-stack) ·
[Run it locally](#run-it-locally) · [Architecture](ARCHITECTURE.md) · [Docs](#docs) · [History](#history)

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

## Tech stack

<table align="center">
  <thead>
    <tr>
      <th>Category</th>
      <th>Stack</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td nowrap><strong>App</strong></td>
      <td>
        <a href="https://react.dev"><img alt="React version" src="https://img.shields.io/github/package-json/dependency-version/tashfiqul-islam/metro-station-finder/react?filename=apps%2Fweb%2Fpackage.json&style=flat-square&label=React&logo=react&logoColor=61DAFB&color=20232A"></a>
        <a href="https://vite.dev"><img alt="Vite version" src="https://img.shields.io/github/package-json/dependency-version/tashfiqul-islam/metro-station-finder/dev/vite?style=flat-square&label=Vite&logo=vite&logoColor=white&color=646CFF"></a>
        <a href="https://www.typescriptlang.org"><img alt="TypeScript version" src="https://img.shields.io/github/package-json/dependency-version/tashfiqul-islam/metro-station-finder/dev/typescript?style=flat-square&label=TypeScript&logo=typescript&logoColor=white&color=3178C6"></a>
      </td>
    </tr>
    <tr>
      <td nowrap><strong>API and hosting</strong></td>
      <td>
        <a href="https://hono.dev"><img alt="Hono version" src="https://img.shields.io/github/package-json/dependency-version/tashfiqul-islam/metro-station-finder/hono?filename=apps%2Fapi%2Fpackage.json&style=flat-square&label=Hono&logo=hono&logoColor=white&color=E36002"></a>
        <a href="https://developers.cloudflare.com/workers/"><img alt="Cloudflare Workers Wrangler version" src="https://img.shields.io/github/package-json/dependency-version/tashfiqul-islam/metro-station-finder/dev/wrangler?style=flat-square&label=Wrangler&logo=cloudflareworkers&logoColor=white&color=F38020"></a>
      </td>
    </tr>
    <tr>
      <td nowrap><strong>Domain and contracts</strong></td>
      <td>
        <a href="https://valibot.dev"><img alt="Valibot version" src="https://img.shields.io/github/package-json/dependency-version/tashfiqul-islam/metro-station-finder/valibot?filename=packages%2Fcontracts%2Fpackage.json&style=flat-square&label=Valibot&color=1E293B"></a>
      </td>
    </tr>
    <tr>
      <td nowrap><strong>Maps</strong></td>
      <td>
        <a href="https://developers.google.com/maps"><img alt="Google Maps Platform: Maps, Places and Routes" src="https://img.shields.io/badge/Google%20Maps%20Platform-Maps%20%C2%B7%20Places%20%C2%B7%20Routes-4285F4?style=flat-square&logo=googlemaps&logoColor=white"></a>
      </td>
    </tr>
    <tr>
      <td nowrap><strong>Tooling</strong></td>
      <td>
        <a href="https://bun.sh"><img alt="Bun version" src="https://img.shields.io/badge/dynamic/toml?url=https%3A%2F%2Fraw.githubusercontent.com%2Ftashfiqul-islam%2Fmetro-station-finder%2Fmain%2Fmise.toml&query=%24.tools.bun&style=flat-square&label=Bun&logo=bun&logoColor=white&color=000000"></a>
        <a href="https://nodejs.org"><img alt="Node.js version" src="https://img.shields.io/badge/dynamic/toml?url=https%3A%2F%2Fraw.githubusercontent.com%2Ftashfiqul-islam%2Fmetro-station-finder%2Fmain%2Fmise.toml&query=%24.tools.node&style=flat-square&label=Node.js&logo=nodedotjs&logoColor=white&color=5FA04E"></a>
        <a href="https://mise.jdx.dev"><img alt="mise minimum version" src="https://img.shields.io/badge/dynamic/toml?url=https%3A%2F%2Fraw.githubusercontent.com%2Ftashfiqul-islam%2Fmetro-station-finder%2Fmain%2Fmise.toml&query=%24.min_version&prefix=%E2%89%A5%20&style=flat-square&label=mise&color=1E293B"></a>
        <a href="https://hk.jdx.dev"><img alt="hk version" src="https://img.shields.io/badge/dynamic/toml?url=https%3A%2F%2Fraw.githubusercontent.com%2Ftashfiqul-islam%2Fmetro-station-finder%2Fmain%2Fmise.toml&query=%24.tools.hk&style=flat-square&label=hk&color=1E293B"></a>
        <a href="https://oxc.rs/docs/guide/usage/linter"><img alt="oxlint version" src="https://img.shields.io/github/package-json/dependency-version/tashfiqul-islam/metro-station-finder/dev/oxlint?style=flat-square&label=oxlint&color=4E4E4E"></a>
        <a href="https://oxc.rs/docs/guide/usage/formatter"><img alt="oxfmt version" src="https://img.shields.io/github/package-json/dependency-version/tashfiqul-islam/metro-station-finder/dev/oxfmt?style=flat-square&label=oxfmt&color=4E4E4E"></a>
      </td>
    </tr>
    <tr>
      <td nowrap><strong>Testing</strong></td>
      <td>
        <a href="https://bun.sh/docs/cli/test"><img alt="bun test version" src="https://img.shields.io/badge/dynamic/toml?url=https%3A%2F%2Fraw.githubusercontent.com%2Ftashfiqul-islam%2Fmetro-station-finder%2Fmain%2Fmise.toml&query=%24.tools.bun&style=flat-square&label=bun%20test&logo=bun&logoColor=white&color=000000"></a>
        <a href="https://vitest.dev"><img alt="Vitest version" src="https://img.shields.io/github/package-json/dependency-version/tashfiqul-islam/metro-station-finder/dev/vitest?style=flat-square&label=Vitest&logo=vitest&logoColor=white&color=6E9F18"></a>
        <a href="https://playwright.dev"><img alt="Playwright version" src="https://img.shields.io/github/package-json/dependency-version/tashfiqul-islam/metro-station-finder/dev/%40playwright%2Ftest?style=flat-square&label=Playwright&color=2EAD33"></a>
        <a href="https://www.deque.com/axe/"><img alt="axe-core for Playwright version" src="https://img.shields.io/github/package-json/dependency-version/tashfiqul-islam/metro-station-finder/dev/%40axe-core%2Fplaywright?style=flat-square&label=axe-core&color=663399"></a>
      </td>
    </tr>
    <tr>
      <td nowrap><strong>Supply chain and CI</strong></td>
      <td>
        <a href="https://docs.github.com/actions"><img alt="GitHub Actions" src="https://img.shields.io/badge/GitHub%20Actions-CI-2088FF?style=flat-square&logo=githubactions&logoColor=white"></a>
        <a href="https://codeql.github.com"><img alt="CodeQL" src="https://img.shields.io/badge/CodeQL-code%20scanning-2F363D?style=flat-square&logo=github&logoColor=white"></a>
        <a href="https://docs.renovatebot.com"><img alt="Renovate version" src="https://img.shields.io/badge/dynamic/toml?url=https%3A%2F%2Fraw.githubusercontent.com%2Ftashfiqul-islam%2Fmetro-station-finder%2Fmain%2Fmise.toml&query=%24.tools%5B%27npm%3Arenovate%27%5D.version&style=flat-square&label=Renovate&logo=renovate&logoColor=white&color=1A1F6C"></a>
      </td>
    </tr>
  </tbody>
</table>

The version badges read `package.json` and `mise.toml` on `main` live, so they never drift.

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

The code is released under the [MIT license](LICENSE). The license covers the code only: it does not let you use the Metro Station Finder name or logo (`apps/web/brand/`) to present another project as this one, and the station and fare data are public facts with sources cited in [the station and fare evidence](docs/evidence/dhaka-mrt-line-6.md).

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
