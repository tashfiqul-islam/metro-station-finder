# Production deploy runbook

Status: plan. Nothing here has been run. Every write below is an owner action; an agent runs only the read-only checks in steps 5 (settings check), 6 and 9 (verification A). The runbook is split by task. Each part is 12 KB or less. Section numbers are unchanged. Decisions and sources are in [ADR-0012](../adr/0012-production-deploy.md).

| Part                                                      | Sections | Use it to                                                                                          |
| --------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------- |
| [Setup](deploy-runbook-setup.md)                          | 1 to 5   | create the environment and token, bootstrap the Worker, connect the domain, switch the workflow on |
| [Checks, rollback, share image](deploy-runbook-checks.md) | 6 to 8   | run read-only checks, roll back by hand, check the share image                                     |
| [Owner writes](deploy-runbook-owner-writes.md)            | 9 to 10  | rate-limit the vitals endpoint, set the Maps key for deploy builds                                 |

The workflow is `.github/workflows/production-deploy.yml` and its logic is `scripts/release/production.ts`. It stays inert until section 5. Do the sections in order.
