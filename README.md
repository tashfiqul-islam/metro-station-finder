# Metro rebuild

This branch starts independent Git history. It contains agent guidance, parity/glossary documents and a minimal executable workspace. No legacy application, dependency lockfile, assets, deployment workflow or Git ancestry was imported.

Legacy baseline: `af903d7a2c1bf08165cfcf4a00ca0c0d73eedead`, kept on the archive branch `legacy-master`. Original reviewed work: PR #9 (METRO-8) and PR #10 (METRO-9); former integration head `d128fb714be68e9cefbefa463fd299eb948ed814`. Their checks are historical evidence, not checks of a new application. Run legacy reproduction snippets only in a separate checkout of the recorded baseline.

Start ticket branches from `main`, the default branch; merge reviewed ticket PRs back into `main` and delete merged ticket branches.

`main` is the default branch; the legacy app is on `legacy-master` (owner decision of 2026-12-15, planning#282); see [development](docs/development.md#default-branch). Do not merge `legacy-master` or another legacy descendant into this lineage.

**Confirmed / Repo-verified:** React/Vite web and a Hono Worker consume a dependency-free shared synthetic status result. No station or fare features exist yet. See [development commands](docs/development.md) and [METRO-11 evidence](https://github.com/tashfiqul-islam/metro-station-finder/blob/docs-archive-2026-12/docs/evidence/metro-11.md). Local preparation checks remain documented in the [dry run](docs/examples/ticket-preparation/README.md). Follow [agent guidance](AGENTS.md), [parity](docs/product/feature-parity.md) and [glossary](docs/product/glossary.md). Quality gates are described in [quality gates](docs/agents/quality-gates.md); METRO-13/14 own preview/release automation.

Project policy: [license](LICENSE) (MIT), [security reporting](SECURITY.md), [contributing](CONTRIBUTING.md), [pull request template](.github/pull_request_template.md) and architecture decisions ([0001](docs/adr/0001-foundation-baseline.md), [0002](docs/adr/0002-runtime-topology.md), [0003](docs/adr/0003-contracts.md), [0004](docs/adr/0004-supply-chain-and-ci-policy.md), [0005](docs/adr/0005-test-strategy.md), [0006](docs/adr/0006-cloudflare-preview.md), [0007](docs/adr/0007-release-sync.md), [0008](docs/adr/0008-default-branch-switch.md), [0009](docs/adr/0009-maps-provider-design.md), [0011](docs/adr/0011-security-headers.md)).
