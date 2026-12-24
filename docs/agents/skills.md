# Reviewed skills

Read when: choosing a process skill, preparing a specification or tickets, or changing the installed skill set or its lock.

## Rules

- Pick the process first (`superpowers:using-superpowers`), then read this repository's instructions and the skill files themselves:
  - A new feature or design: `brainstorming`. Preparation is not approval.
  - Isolation: `using-git-worktrees`.
  - An approved specification of several steps: `writing-plans`, then `subagent-driven-development`. The controller dispatches; the implementer does not spawn.
  - A behavior change: `test-driven-development`. A failing check first.
  - A failure or bug: `systematic-debugging`. The cause before the patch.
  - Finishing: `verification-before-completion`, `requesting-code-review`, `receiving-code-review`, `finishing-a-development-branch`.
  - Unclear requirements: `grill-me`. Domain language or decisions: `grill-with-docs`, against the [glossary](../product/glossary.md) and the ADRs.
  - Specification, tickets and readiness: `to-prd`, `to-issues`, `triage`. Drafts stay local until publishing is authorized.
- A specification says who approved it, the problem and outcome, the scope and exclusions, the contracts and failure behavior, and any open decision. It splits the work into slices by what the user can observe, each with acceptance and failure checks. Settled product rules live in `docs/specifications/`.
- Write nothing during a read-only discussion. A prepared slice still needs authorization to implement, and launches no agents by itself.
- The glossary is canonical: use its terms, report a missing one instead of coining it, create no `CONTEXT.md`, and say so when a result contradicts an ADR.
- `docs/agents/skills.lock.json` pins the reviewed skill files by SHA-256. Changing the installed skills is a separate, authorized change: save the current files outside the repository, read every changed file, then update the lock (uppercase, from `Get-FileHash -Algorithm SHA256`). Never regenerate pins to silence a difference or overwrite shared skills to pass, and restore the saved files if the change fails. No script compares the installed files with the lock; do it by hand.

## Enforced by

- `scripts/gates/skills-lock.test.ts`: the lock records a home path.

## Read more

- [Workflow](workflow.md), [tracker](tracker.md).
