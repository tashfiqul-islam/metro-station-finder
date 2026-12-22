# Tracker

Read when: reading, preparing, creating or changing tickets, specs, labels, fields, states, milestones or hierarchy.

## Rules

- Tickets are GitHub issues in the private repo `metro-station-finder/planning`, tracked in the org project **Metro**. This repo holds code only; never open tickets here. Use `gh` or the GitHub MCP connector; Status changes go through `gh`, because the connector has no project tools. This guide authorizes no writes.
- `METRO-NN` is `metro-station-finder/planning#NN`; write it that way here, because a bare `#NN` means a pull request in this repo.
- Issue types are Initiative, Epic, Task and Bug, nested as sub-issues. Every Task or Bug has exactly one parent.
- Project Status is the workflow state: Backlog, Ready, In Progress, In Review, Done, Cancelled. Never use the retired `Specifying` option, add options or mirror a state as a label. A new ticket starts in Backlog. Close Done issues as completed; close Cancelled ones as not planned with a reason comment, then set Status.
- Triage roles map to Status: `needs-triage` is Backlog, `needs-info` is Backlog plus `blocked`, `ready-for-agent` and `ready-for-human` are Ready with Mode `AFK` or `HITL`, `wontfix` is Cancelled.
- Labels: exactly one `area:*` (`agents`, `api`, `delivery`, `docs`, `domain`, `tooling`, `web`), any `quality:*` (`accessibility`, `maintainability`, `observability`, `performance`, `security`, `testing`), and the flags `needs-decision`, `needs-owner-action` and `blocked` only while true (`blocked` needs a blocked-by link). New labels need owner approval.
- Issue fields are optional; set one when it helps. Spec holds an immutable `path@SHA`, not a mutable link.
- Dependencies are native blocked-by links (`gh issue edit NN --add-blocked-by MM`), never body text; never remove one just to reach Ready.
- Create with the planning repo's issue forms or `gh issue create --type`, following the [ticket template](../templates/ticket.md). Search for an existing issue first; create blockers before dependents; never retry a create blindly.
- Create the branch from the ticket: `gh issue develop NN --repo metro-station-finder/planning --branch-repo tashfiqul-islam/metro-station-finder --base main --name ticket/planning-NN-slug`. The PR body's Ticket line names `metro-station-finder/planning#NN`.
- Status moves by hand: set In Progress when work starts and In Review when the PR opens. After the merge, close the issue as completed; the project's close automation sets Done. Done and Cancelled never move back. The template carries `- Closes ticket: yes`; write `no` for a PR that is one step of a ticket, and leave the issue open.
- Move to Ready only when authorized and the readiness review passes. Done needs fresh acceptance evidence, resolved review, green CI and an authorized merge ([workflow](workflow.md)). Ticket merges target `main`, the default branch.
- A missing tool capability is a stop condition: report it and get an authorized route.

## Enforced by

- Nothing automated: Status, links and the base branch are kept by hand and by review. Change this file, workflow.md and CONTRIBUTING.md together when the base branch changes.

## Read more

- [Workflow](workflow.md), [glossary](../product/glossary.md).
