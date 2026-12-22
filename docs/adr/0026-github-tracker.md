# ADR-0026: GitHub issues and the Metro project as the tracker

- Status: Accepted
- Date: 2026-11-15
- Supersedes: ADR-0001 (decision 6, the issue tracker)

## Context

[ADR-0001](0001-foundation-baseline.md) chose Plane as the tracker. The Plane trial ended on 2026-11-11 and the owner will not pay for it. A project on the personal GitHub account was not an option, because personal accounts get no issue types or issue fields.

## Decision

- Tickets are GitHub issues in the private repository `metro-station-finder/planning` in the free organization `metro-station-finder`, with issue types Initiative, Epic, Task and Bug, sub-issues, native blocked-by links, and the organization issue fields Initiative, Module, Release, Mode, Spec, Priority, Effort, Start date and Target date.
- They are tracked in the organization project Metro (number 1), whose Status is the workflow state. The code repository holds code only.
- Status moves by hand; the project's built-in close automation sets Done when an issue closes. The tracker workflows, the GitHub App `metro-tracker-sync` and its secrets are retired (planning#320).
- The [tracker guide](../agents/tracker.md) is the operating manual. Releases are GitHub-native ([ADR-0027](0027-github-native-releases.md)).

## Consequences

- One host for code and tickets; `gh` and the GitHub MCP connector work with no extra connector.
- The connector has no project tools, so Status writes go through `gh`.
- Linear, Jira or a paid Plane plan would add a second host or a cost for no gain.

Enforced by: review only.

## Amendments

- 2026-12-22, planning#320: the tracker workflows, the GitHub App `metro-tracker-sync` and its secrets were deleted; Status moves by hand.
