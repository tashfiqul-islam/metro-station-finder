# ADR-NNNN: Short decision title

- Status: Accepted | Superseded by ADR-NNNN | Deprecated | Rejected
- Date: YYYY-MM-DD
- Supersedes: ADR-NNNN (the part, when only part)
- Amends: ADR-NNNN (what)

One page at most. Merging the pull request is the owner's acceptance, so a new ADR is `Accepted` with the pull request date. Relation lines are optional, one per relation: `Supersedes`, `Superseded in part by`, `Amends` and `Amended by`. Each is mirrored in the other ADR, except that an ADR fully superseded is deleted, dropped from `README.md` and named as `ADR-NNNN (deleted; in git history)`. Numbers are never reused. Delete the unused relation lines and this paragraph in a real ADR.

## Context

The problem and the constraints, in a few sentences.

## Decision

The decision as it stands today, in full sentences ("We will ..."). An amendment edits this section; it does not append prose.

## Consequences

What becomes easier or harder, and what must be revisited.

Enforced by: `<test, gate or script>`, or `review only`.

## Amendments

Optional. One dated line per change after acceptance, newest last: `- YYYY-MM-DD, planning#NN: what changed.`
