# ADR-0008: `main` is the only integration branch

- Status: Accepted
- Date: 2026-11-04

## Context

The app was rebuilt from nothing with its own Git history. Schedules, Renovate and CODEOWNERS follow the default branch, so there must be one branch that everything targets, and the 2024 app must not be lost.

## Decision

- `main` is the default branch and the only integration branch. Every pull request targets it.
- The legacy app stays on `legacy-master` at `af903d7a2c1bf08165cfcf4a00ca0c0d73eedead`, protected by a ruleset against deletion and force-push. Tags `v0.0.1` and `v0.0.2` belong to it. Never merge it, or anything descended from it, into `main`.
- `main` is never rewritten. A mistake is fixed forward with a pull request.

## Consequences

- `legacy-master` is the only online copy of the legacy history after `v0.0.2`.

Enforced by: the rulesets on `main` and `legacy-master`.
