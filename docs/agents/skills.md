# Reviewed skills

Read when: choosing a process skill, preparing a specification or tickets, or changing the installed skill set or its lock.

## Rules

- Pick the process first (`superpowers:using-superpowers`), then read this repository's instructions and the installed skill files themselves. Passing hashes do not prove a process was followed.
- Triggers:
  - Creative feature or design: `brainstorming`. Preparation is not approval.
  - Isolation: `using-git-worktrees`.
  - Approved multi-step spec: `writing-plans`, with bounded verification.
  - Authorized plan execution: `subagent-driven-development`. The controller dispatches; the implementer does not spawn.
  - Behavior work: `test-driven-development`. Failing check first.
  - Failure or bug: `systematic-debugging`. Cause before patch.
  - Completion: `verification-before-completion`, `requesting-code-review`, `receiving-code-review`, `finishing-a-development-branch`.
  - Unclear requirements: `grill-me`. Domain language or decisions: `grill-with-docs`, against the [glossary](../product/glossary.md), [parity](../product/feature-parity.md) and ADRs; write nothing during read-only discussion.
  - Specification: `to-prd` with the [specification template](../templates/specification.md). Slicing: `to-issues` with the [ticket template](../templates/ticket.md) and the [tracker](tracker.md); a local draft until publishing is authorized. Readiness: `triage`.
- Tickets are issues in `metro-station-finder/planning`, never in this repo. A prepared slice still needs implementation authorization and launches no agents by itself.
- The glossary is canonical: use its terms, report a missing term instead of coining one, create no competing `CONTEXT.md`, and say so when output contradicts an ADR.
- `docs/agents/skills.lock.json` pins the reviewed skill files by SHA256 for `claude-code`. Installing or updating skills is a separate authorized change: save the current files outside the product tree first, read and review every changed file, update the lock only after review (uppercase SHA256 from `Get-FileHash -Algorithm SHA256`), and never regenerate pins to silence drift or overwrite shared skills to pass. Restore the saved files if adoption fails.
- Verify with `scripts/windows/verify-metro-preparation.ps1 -SkillRoots $roots` and `scripts/windows/test-metro-preparation.ps1 -SkillRoots $roots` (PowerShell 7, real roots for `superpowers`, `pocock` and `tooling`).

## Enforced by

- `scripts/policy/agent-docs.test.ts`: the lock keeps `agent: claude-code` and records no home path.
- `scripts/windows/verify-metro-preparation.ps1`: a missing, escaped or changed file. Fix the install or re-pin after review; do not edit the check.

## Read more

- [Workflow](workflow.md), [tracker](tracker.md).
