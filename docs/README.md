# Documentation map

A document stays only if an agent or the owner reads it before a task. Agents start from the root `AGENTS.md`, which routes to the guides. Back after a long break? Start with [coming back](runbooks/coming-back.md).

| Path                           | What it is                                                                           |
| ------------------------------ | ------------------------------------------------------------------------------------ |
| `docs/agents/`                 | guides: standing rules routed from `AGENTS.md`                                       |
| `docs/agents/skills.lock.json` | pinned skill hashes, checked by scripts and tests                                    |
| `docs/runbooks/`               | owner procedures: coming back, deploy, release, uptime, tokens                       |
| `docs/adr/`                    | decisions, `NNNN-title.md`; `README.md` indexes them, `0000-template.md` is the form |
| `docs/specifications/`         | settled product behavior that code and tests do not state                            |
| `docs/evidence/`               | the station and fare data sources                                                    |
| `docs/product/`                | legacy parity, glossary, brand                                                       |
| `docs/development.md`          | local workspace facts                                                                |
| `docs/templates/`              | specification and ticket forms                                                       |
| `docs/examples/`               | synthetic untrusted-input fixture                                                    |
| `docs/assets/readme/`          | SVGs for the root `README.md`, light and dark                                        |

## Rules

- Code owns exact shapes. A doc links the file; it does not copy the type.
- The tracker (`metro-station-finder/planning`) owns work and status. No task lists in documents.
- Git owns history. Superseded text is deleted. An ADR whose decision is fully replaced is deleted; `docs/adr/README.md` indexes the current ones. ADR-0010 stays unused; a new ADR takes the next number. ADR status words: `Accepted`, `Superseded by ADR-NNNN`, `Deprecated`, `Rejected`.
- Size caps: `AGENTS.md` at most 8,192 bytes, each guide at most 6,144 bytes, each runbook at most 12,288 bytes.
- Older evidence lives at the signed tag `docs-archive-2026-12`; later deletions are in git history only. `AGENTS.md` and the guides never link the archive.
