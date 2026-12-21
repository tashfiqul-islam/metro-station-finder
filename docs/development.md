# Local workspace

The repository holds a React and Vite web app (`apps/web`), a Hono Cloudflare Worker (`apps/api`), a dependency-free domain package (`packages/core`) and a schema package (`packages/contracts`). The Worker has one route, `POST /api/vitals`; the screens are listed in `apps/web/src/routes.tsx`. No Cloudflare login, account, database, container or secret is needed locally.

## Setup

Prerequisites: mise, Git 2.54 or newer, and PowerShell 7 for the skill preparation checks. Review `mise.toml` and trust it if mise asks. Then, once per checkout or linked worktree:

```powershell
bun run setup
```

`setup` runs `mise install --locked`, `mise exec -- bun run bootstrap` and `mise exec -- hk install --mise` in order, stops at the first failure and is safe to rerun. It points `MISE_GLOBAL_CONFIG_FILE` at an empty file, `.local/mise-global-empty.toml`, and sets `MISE_CEILING_PATHS` to the checkout's parent folder, so neither a personal global mise config nor a parent-folder one can break `--locked`. To do this by hand, create an empty file whose name ends in `.toml`, set `MISE_GLOBAL_CONFIG_FILE` to its absolute path, then run the three commands. `setup` and `bootstrap` fail, naming the file, when a mise config outside the repository adds a tool the lock does not record.

`bootstrap` checks the exact runtimes and installs `bun.lock` with `--frozen-lockfile`, so dependency drift fails. A mise older than `min_version` in `mise.toml` fails with an upgrade message: run `mise self-update`, then `mise install`.

Playwright browsers are not part of bootstrap. Install Chromium once with `mise exec -- bun run playwright install chromium`; add `firefox webkit` to run the CI browser set locally.

## Commands

- `bun run check:fast`: runtime pins, Oxfmt format check, type-aware Oxlint and the fixture-coordinate check. The Claude Code Stop hook runs it.
- `bun run check`: `check:fast`, then the dependency-cruiser layering gate, Knip (`unused` and `unused:production`), the Markdown link gate, `branches:check`, Worker binding type freshness, actionlint with shellcheck and zizmor, the Renovate config check, the Bun suite for `scripts` with coverage, the Vitest suites with coverage, and `tsc -b` over every TypeScript project.
- `bun run build`: `vite build` (client in `apps/web/dist/client`, Worker bundle in `apps/web/dist/metro_scaffold`), then a Wrangler dry run into `apps/api/dist`. It deploys nothing.
- `bun run dev`: Vite with `@cloudflare/vite-plugin` serves the SPA and the Worker on one origin, `http://127.0.0.1:5173`, with the Worker in workerd. The port must be free.
- `bun run smoke`: after `build`, Playwright runs `e2e/*.e2e.ts` against `vite preview` on the first free port from 4173 (`SMOKE_PORT` fixes it). It checks the API envelopes and a deep link, drives each journey, and fails a test on a console error, a page error or an axe violation. No retries; failures keep a trace, a screenshot and `playwright-report/`. The lab web-vitals spec runs last, alone.

Unknown `/api/*` paths return a 404 `{ error: { code, message } }`; other unknown paths serve the SPA.

## Windows and Linux

- Windows 11 and Ubuntu 26.04 under WSL2 are where `check` has passed locally. CI runs on Linux; an advisory Windows workflow runs on `main` pushes. macOS and ARM are not exercised.
- Ubuntu 26.04 packages Git 2.53, which is too old: `hk install` then writes legacy shims and the real hook-install test is skipped (look for the `SKIPPED real hk install test` line). Install a newer Git and confirm `git --version`.
- On Windows, a temporary-folder removal can fail with `EBUSY` under heavy parallel load from other processes; rerun before treating it as a defect.
- A managed machine whose temporary or profile folders change between calls can pin them inside the checkout with `MISE_DATA_DIR`, `BUN_TMPDIR` and `PLAYWRIGHT_BROWSERS_PATH` set to folders under `.local/`. Ordinary machines need none of these. `.local`, dependencies, build output and Wrangler state are ignored by Git.
- No devcontainer is provided: mise already reproduces the toolchain on both systems.

## Agent entry point

`CLAUDE.md` is a regular file containing only `@AGENTS.md`, so every OS gets the instructions without symlink support. `scripts/gates/tools.ts` fails when it is a symlink, missing or different.

## TypeScript and the editor

- Test code is kept out of the production projects, so there are several project configs. The root `tsconfig.json` is a solution file that references all of them, so the editor and the linter open each file in the project the gates use. Add a new project config to its references; `scripts/policy/tsconfig-projects.test.ts` fails on an unreferenced config or an orphan `.ts` file.
- `bun run typecheck` is one `tsc -b` over the solution. It writes ignored `*.tsbuildinfo` files and emits nothing. `erasableSyntaxOnly` rejects enums, runtime namespaces and parameter properties.
- The compiler is TypeScript 7. `@typescript/typescript6` stays only for dependency-cruiser's parser (`scripts/gates/dependency-parser.ts`) until TypeScript 7 ships a stable JavaScript API.
- VS Code: `.vscode/settings.json` turns on the TypeScript 7 language server (`js/ts.experimental.useTsgo`) and `.vscode/extensions.json` recommends `TypeScriptTeam.native-preview`. Cursor needs that extension installed by hand.
- `skipLibCheck: true` is set only in `scripts/tsconfig.json`, `apps/web/tsconfig.json` and `tsconfig.dom-test.json`, because `@types/google.maps` and Wrangler's declarations fail the strict base settings. Source checking stays strict. Revisit both on upgrades.
- In `scripts/` tests use `expectRejection(promise, message?)` from `scripts/lib/test-support.ts` instead of awaiting `expect(promise).rejects`.

## Configuration

- `package.json` owns runtime metadata and exact direct dependency pins; `mise.toml` mirrors the runtime versions; `bunfig.toml` enforces exact additions, no automatic install, isolated linking and a text lockfile. Update pins and the lock together and run every gate.
- Root owns build and test tooling; app manifests own runtime dependencies. There is no workspace orchestrator.
- `apps/api/worker-configuration.d.ts` is generated by `bun run --cwd apps/api types` and is the only source of Workers types; `bun run types:check` fails when it is stale.
- Oxlint runs type-aware with `--deny-warnings` from `.oxlintrc.json`. Oxfmt reads `.oxfmtrc.json` and `.editorconfig`; `bun run format` writes, `bun run format:check` only checks. `scripts/policy/lint-config.test.ts` fails if type-aware linting, the strict categories or import sorting are removed.
- Node runs the Vite and Wrangler tooling and native TypeScript scripts; Bun installs, tests and orchestrates. After upgrading Vite, the Cloudflare plugin or Wrangler, recheck `dev`, `smoke` and the dry run. The Worker `compatibility_date` must not be newer than the installed workerd supports.
- Committed `.env.example` and `.dev.vars.example` files hold dummy values only.

See [architecture](agents/architecture.md) for package boundaries and [quality gates](agents/quality-gates.md) for CI.
