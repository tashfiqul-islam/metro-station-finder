# scripts

Repository tooling, one folder per concern. Each script sits next to its test (`name.ts`, `name.test.ts`).
Every `.ts` file sits in `scripts/<folder>/`.
Run scripts from the repository root (`node scripts/gates/links.ts`); most are wired in `package.json`,
`hk.pkl` or `.github/workflows/`. Folders are one level deep.

| Concern            | Folder         | What is in it                                                                                                                                                                                                               |
| ------------------ | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repository checks  | `gates/`       | The gates of `bun run check` and the scans: links, bundle budget, configuration and tool pins, fixture coordinates, secrets, formatting, hook status, design contrast, tool preflight, `bun run setup`.                     |
| CI and review      | `ci/`          | Changed-files and CI result checks, commit-message and Reviewer record checks and poster, workflow lint and policy, and the tests that pin the workflow files.                                                              |
| Release and deploy | `release/`     | Preview and production deploy helpers and the tag rule (with the API envelope check), the Cloudflare token check (`cloudflare-token-check.sh`), and their workflow tests. The uptime probe is inline in `uptime-probe.yml`. |
| Browser checks     | `smoke/`       | `bun run smoke`, its gzip proxy, the smoke port and the lab web-vitals rules.                                                                                                                                               |
| Build steps        | `build/`       | The web build's plugins and steps: the brand asset lock, prerender, route preloads, the 404 page, the React Compiler gate, the Maps key check, site origin and the offline shell worker.                                    |
| Agent hooks        | `agent-hooks/` | The Claude Code hooks in `.claude/settings.json`: the bypass guard and the Stop hook that runs `check:fast`.                                                                                                                |
| Shared helpers     | `lib/`         | Type guards, clean Git environment, test support and the `gh` stand-in.                                                                                                                                                     |

`tsconfig.json` here is the scripts project (see ADR-0015); it covers every folder.
