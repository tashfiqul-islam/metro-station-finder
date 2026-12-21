# Documentation map

Every file under `docs/` has one kind, assigned by the Map table. `scripts/gates/docs-structure.test.ts` fails on a docs file with no map row and on a row that matches no file; `scripts/gates/agent-docs-size.ts` reads the Map to tell a capped guide from an exempt runbook. Agents start from the root `AGENTS.md`, which routes to the guides.

## Kinds

| Kind      | What it is                                                        | Must never contain                                 |
| --------- | ----------------------------------------------------------------- | -------------------------------------------------- |
| index     | this map                                                          | rules or content that belong to another kind       |
| guide     | standing rules and how-tos for agents and contributors            | per-ticket status, secrets, copied code            |
| runbook   | an operational procedure the owner runs at a known moment         | undated claims that it was run; secrets            |
| contract  | current settled behavior (`docs/specifications/`)                 | copied exact types, implementation checklists      |
| decision  | an ADR: one decision, its context and consequences, one page      | work tracking, history                             |
| evidence  | the sourced record behind data the code ships                     | policy                                             |
| reference | product facts and local-development facts the code does not state | rules for agents (those are guides)                |
| template  | a form copied to start a spec, ticket or ADR                      | real content for one ticket                        |
| example   | synthetic fixtures that demonstrate a template or protocol        | real tracker entities or credentials               |
| data      | machine-read files that a script or test checks                   | prose rules                                        |
| asset     | an image the root README shows, in a light and a dark file        | text found only in the image; real locations, keys |

## Map

First cell is a path: a trailing `/` covers a directory, otherwise it is one file. An exact file row beats a directory row.

| Path                           | Kind      | Note                                                                    |
| ------------------------------ | --------- | ----------------------------------------------------------------------- |
| `docs/README.md`               | index     | this file                                                               |
| `docs/agents/`                 | guide     | policies and how-tos routed from `AGENTS.md`                            |
| `docs/agents/skills.lock.json` | data      | pinned skill hashes, checked by the preparation scripts and tests       |
| `docs/runbooks/`               | runbook   | owner procedures: deploy, release, uptime, tokens, GitHub settings      |
| `docs/adr/`                    | decision  | numbered `NNNN-title.md`; `0000-template.md` is the form                |
| `docs/adr/0000-template.md`    | template  | the ADR form                                                            |
| `docs/specifications/`         | contract  | settled behavior that code and tests do not state on their own          |
| `docs/evidence/`               | evidence  | the station and fare data sources; files the quality-gates guide cites  |
| `docs/product/`                | reference | legacy parity, glossary and the brand note                              |
| `docs/archive-2026-12.txt`     | data      | paths archived to tag `docs-archive-2026-12`, checked by the link test  |
| `docs/development.md`          | reference | local workspace facts                                                   |
| `docs/templates/`              | template  | specification and ticket forms                                          |
| `docs/examples/`               | example   | synthetic preparation and untrusted-input fixtures                      |
| `docs/assets/readme/`          | asset     | SVGs for `README.md`: the banner, the How it works diagram, the divider |

## Rules

- **Code owns exact shapes.** Types, schemas, error codes and routes live in `packages/` and `apps/`. A doc links the file; it does not copy the type.
- **The tracker owns work** (issues in `metro-station-finder/planning`). Status and task lists live in the ticket, not in a document.
- **Git owns history.** Superseded text is deleted, not kept; old text stays in git. An ADR whose decision is fully replaced becomes a three-line stub naming its successor, so numbers stay stable. ADR-0010 is unused and stays unused; a new ADR takes the next number.
- **No task lists in specifications.** Markdown task-list items (`- [ ]`) in `docs/specifications/` are rejected by a check.
- **Size caps.** `AGENTS.md` is at most 8,192 bytes, each guide at most 6,144 bytes, all `docs/agents/*.md` together at most 80,000 bytes, and each runbook at most 12,288 bytes. `scripts/gates/agent-docs-size.test.ts` checks all four.
- **ADR status words:** `Accepted`, `Superseded by ADR-NNNN`, `Deprecated`, `Rejected`. Merging the pull request is the owner's acceptance.

## Archive

Older evidence and plans were removed in planning#213 and planning#261 and stay readable at the signed tag `docs-archive-2026-12`. Links to them are permalinks `https://github.com/tashfiqul-islam/metro-station-finder/blob/docs-archive-2026-12/<path>`, and every linked path must be listed in `docs/archive-2026-12.txt` (`scripts/gates/archive-links.test.ts`). `AGENTS.md` and the guides never link the archive tag. Everything deleted later (planning#323) is in git history only.

## Adding a document

Pick the kind first. If none fits, add the kind here in the same pull request. A docs file whose row is missing fails `bun test`.
