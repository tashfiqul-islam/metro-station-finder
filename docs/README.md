# Documentation map

Back after a long break? Start with [coming back](runbooks/coming-back.md). Agents start from [AGENTS.md](../AGENTS.md).

| Path                                                   | What it is                                                           |
| ------------------------------------------------------ | -------------------------------------------------------------------- |
| [Coming back](runbooks/coming-back.md)                 | from nothing to a safe release, on one page                          |
| `docs/runbooks/`                                       | owner procedures: deploy and release, tokens and data checks, uptime |
| [`docs/adr/`](adr/README.md)                           | the decisions in force, and why                                      |
| `docs/agents/`                                         | standing rules, one guide per kind of work, routed from `AGENTS.md`  |
| [Local workspace](development.md)                      | setup, commands and platform notes                                   |
| [Glossary](product/glossary.md)                        | the words the app, code and documents use                            |
| [Nearest station](specifications/nearest-station.md)   | the station and fare rules, with their reasons                       |
| [Legacy parity](product/feature-parity.md)             | what the 2024 app did, and what replaced it                          |
| [Brand](product/brand.md)                              | logo, icons, share image and screenshots                             |
| [Line 6 data](evidence/dhaka-mrt-line-6.md)            | the source of every station and fare                                 |
| `docs/assets/`                                         | README pictures and release posters                                  |
| `docs/examples/`                                       | a made-up hostile ticket, for testing agents                         |
| `README.md`, `ARCHITECTURE.md`                         | what the app is, and the map of the code                             |
| `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md` | how to contribute, report a vulnerability and behave                 |

## Rules

- Keep a document only if someone reads it before doing a task. One fact lives in one place; link to it.
- Write plain, short sentences that say what is true today. Git owns history and the tracker owns tasks: no ticket numbers, dated amendments or status notes.
- Code owns exact shapes. Name the file; do not copy the type.
- Size caps, checked by `scripts/gates/doc-size.test.ts`: `AGENTS.md` 8,192 bytes, a guide 6,144 bytes, a runbook 12,288 bytes.
- Older evidence is at the signed tag `docs-archive-2026-12`.
