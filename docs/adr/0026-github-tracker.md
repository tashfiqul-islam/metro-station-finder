# ADR-0026: GitHub issues and the Metro project as the tracker

- Status: Accepted
- Date: 2026-11-15

## Context

One person needs one free place for tickets, close to the code, that agents can use through `gh`. Personal GitHub accounts have no issue types or issue fields; free organizations do.

## Decision

- Tickets are issues in the private repository `metro-station-finder/planning`, in the free organization `metro-station-finder`, tracked in its project Metro. The code repository holds code only.
- The project's Status is the workflow state and moves by hand; closing an issue sets Done.
- The [tracker guide](../agents/tracker.md) says how to use it.

## Consequences

- One host for code and tickets, with nothing to sync.
- The GitHub connector has no project tools, so Status changes go through `gh`.

Enforced by: review only.
