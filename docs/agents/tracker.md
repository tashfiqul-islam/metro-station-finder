# Tracker

Read when: reading, preparing, creating or changing tickets, labels, fields, states, milestones or hierarchy.

## Rules

- Tickets are GitHub issues in the private repository `metro-station-finder/planning`, in the organization project **Metro**. This repository holds code only; never open a ticket here. Use `gh`; the GitHub connector has no project tools. This guide authorizes no writes.
- Write a ticket as `planning#NN` or `metro-station-finder/planning#NN`: a bare `#NN` is a pull request here. `METRO-NN` is the old spelling of the same number.
- Types are Initiative, Epic, Task and Bug, nested as sub-issues. Every Task or Bug has exactly one parent.
- The project Status is the state: Backlog, Ready, In Progress, In Review, Done, Cancelled. A new ticket starts in Backlog. Never add a state or copy one into a label. It moves by hand: In Progress when work starts, In Review when the PR opens. After the merge, close the issue as completed, which sets Done. Close a cancelled one as not planned, with a reason, then set Cancelled. Done and Cancelled never move back.
- Triage roles map to Status: `needs-triage` is Backlog, `needs-info` is Backlog plus `blocked`, `ready-for-agent` and `ready-for-human` are Ready with Mode `AFK` or `HITL`, `wontfix` is Cancelled.
- Labels: exactly one `area:*` (`agents`, `api`, `delivery`, `docs`, `domain`, `tooling`, `web`), any `quality:*` (`accessibility`, `maintainability`, `observability`, `performance`, `security`, `testing`), and `needs-decision`, `needs-owner-action` or `blocked` only while true (`blocked` needs a blocked-by link). New labels need the owner's approval.
- Fields and milestones are optional. The Spec field holds a fixed `path@SHA`.
- Dependencies are native blocked-by links (`gh issue edit NN --add-blocked-by MM`), never text; never remove one just to reach Ready.
- Create a ticket with the planning repository's issue forms: outcome, scope, exclusions, acceptance criteria and check plan. Search for an existing one first, create blockers first, and never retry a create blindly.
- Branch: `gh issue develop NN --repo metro-station-finder/planning --branch-repo tashfiqul-islam/metro-station-finder --base main --name ticket/planning-NN-slug`. The PR's Ticket line names the ticket. It says `Closes ticket: yes`, or `no` when the PR is one step of the ticket.
- Move to Ready only when authorized and ready ([workflow](workflow.md#tickets-and-prs)). Done needs fresh acceptance evidence, a resolved review, green CI and an authorized merge.
- A missing tool capability is a stop condition: report it and get an authorized route.

## Enforced by

- Nothing automated; review only.
