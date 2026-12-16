# Tracker

Read when: reading, preparing, creating or changing tickets, specs, labels, fields, states, milestones or hierarchy.

## Rules

- Tickets live in the private repo `metro-station-finder/planning` as GitHub issues, tracked in the org project **Metro** (`github.com/orgs/metro-station-finder/projects/1`). This public repo holds code only; never open tickets here. Use `gh` (2.94 or later) or the GitHub MCP connector; the connector has no project tools, so project Status changes go through `gh`. This guide authorizes no writes: research, settled spec, approved slices, authorized creation, readiness review, then separately authorized implementation.
- Keys: `METRO-NN` is `metro-station-finder/planning#NN`. Issues 1-137 were migrated from Plane, which is retired: never write to it. In this repo, reference a ticket as `metro-station-finder/planning#NN`; a bare `#NN` here means a pull request in this repo.
- Issue types: Initiative, Epic, Task, Bug. Hierarchy is sub-issues: Initiative → Epic → Task or Bug (an umbrella Task may hold slice Tasks). Every Task or Bug has exactly one parent; read the tree with `gh issue view NN --json parent,subIssues`.
- Project Status is the workflow state: Backlog, Ready, In Progress, In Review, Done, Cancelled. The project still holds a retired `Specifying` option: never use it (the owner removes it in project settings, planning#202). Do not add options or duplicate a state as a label. A new ticket starts in Backlog. Close Done issues as completed and Cancelled ones as not planned with a reason comment, then set Status (the project's close automation sets Done, so a Cancelled item needs Status set after closing).
- Triage roles map to Status, not labels: `needs-triage` is Backlog; `needs-info` is Backlog plus `blocked`; `ready-for-agent` and `ready-for-human` are Ready with field Mode `AFK` or `HITL`; `wontfix` is Cancelled.
- Labels classify. Exactly one `area:*`: `agents`, `api`, `delivery`, `docs`, `domain`, `tooling`, `web`. Zero or more `quality:*`: `accessibility`, `maintainability`, `observability`, `performance`, `security`, `testing`. Status flags only while true: `needs-decision`, `needs-owner-action`, `blocked` (needs a blocked-by link and an explanation). Remove a flag when resolved or when the item closes. New labels need owner approval and a one-line description.
- Org issue fields (visible to members only): Initiative, Module, Release, Mode, Spec, Priority, Effort, Start date, Target date. Every field is optional ([ADR-0038](../adr/0038-right-sized-pr-workflow.md)); set one when it helps. Release means intended shipping, not shipped. Spec holds the spec ID and immutable revision (path@SHA); a link to a mutable page is not provenance.
- Milestones are optional acceptance checkpoints in the planning repo. What a pull request must carry is the Ticket line.
- Dependencies are native blocked-by links on the dependent issue (`gh issue edit NN --add-blocked-by MM`); read back both ends. Never use body text instead, and never remove a dependency just to reach Ready.
- Create with the planning repo's issue forms (Task, Bug, Epic, Initiative) or `gh issue create --type`; the body follows the [ticket template](../templates/ticket.md). Create blockers before dependents. Look up an existing issue before creating (`gh issue list --search`); never retry a create blindly or delete duplicates automatically.
- Branches: create the work branch from the ticket so its pull request shows in the issue's Development section: `gh issue develop NN --repo metro-station-finder/planning --branch-repo tashfiqul-islam/metro-station-finder --base BASE --name ticket/metro-NN-slug`, where BASE is the branch named in "Ticket merges target" below. The PR body's Ticket line names `metro-station-finder/planning#NN`. `tracker-start.yml` sets In Progress when the ticket branch is created (only from Backlog or Ready), and `tracker-sync.yml` moves the ticket: In Review when the PR opens or is marked ready, Done and closed as completed on merge, In Progress when closed unmerged from In Review. Done and Cancelled never move back. A merge counts as the authorized merge. The template carries `- Closes ticket: yes`; for a pull request that is one step of a ticket, or leaves acceptance checks for after merge, change it to `no`: its merge sets In Progress and leaves the issue open. Write exactly `yes` (also the default without the line) or `no`; another value or spelling, both, or an oversize body fails the sync and changes nothing. The job runs the base commit's script, so a pull request whose base predates the script it relies on must merge the base branch in first. The sync reads the Ticket ID line or the branch name and fails when they disagree. If it fails or its App is missing, move Status and close by hand ([runbook](../runbooks/maintenance-runbook-tooling.md#tracker-sync-github-app-planning153)).
- Move to Ready only when authorized and the readiness review passes. Done needs fresh acceptance evidence, resolved review, green CI and an authorized merge ([workflow](workflow.md)). Ticket merges target `main`, the default branch ([workflow](workflow.md#execution)).
- A missing tool capability is a stop condition: report the limit and get an authorized route.

## Enforced by

- `scripts/ci/tracker-sync.ts` (`tracker-start.yml` for branch creation, `tracker-sync.yml` for pull requests): Status moves; tested in `tracker-sync.test.ts`.
- `scripts/gates/base-branch.ts` (`branches:check`): fails when this file, workflow.md and CONTRIBUTING.md name different base branches. Change them together.

## Read more

- Migration tools and the Plane-to-GitHub mapping: `tools/migration/` in the planning repo.
- [Glossary](../product/glossary.md).
