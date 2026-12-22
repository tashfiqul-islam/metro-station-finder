# Observability

Read when: adding or reading logs, traces or request signals, changing Workers Logs settings, or diagnosing a failure.

## Rules

- State which event occurred, which stage failed and what observation proves recovery. Keep provider response, app outcome and user-visible state distinct. Use synthetic fixtures and sanitized identifiers; never paste credential-bearing URLs. Record missing telemetry as Unknown; never invent dashboards, trace ids, retention or health guarantees. New instrumentation needs ticket scope.
- Every `/api/*` response carries `x-request-id`: a client value matching `^[A-Za-z0-9_-]{8,64}$` is echoed, anything else is replaced by a UUID. Each request writes one JSON line; the `LogLine` type in `apps/api/src/app.ts` is the allow-list, so query strings, headers, bodies, cookies and error messages are never logged. Workers Observability collects these lines, so their shape is the integration contract. Reproduce with `bun run test:vitest` (the API tests run in workerd under Vitest; Bun ignores `apps/`).
- `apps/api/wrangler.jsonc` writes the same `observability` object out in full for the default environment and for `env.preview`, with every logs setting nested under `logs` and no top-level `head_sampling_rate`:
  - `enabled: true`
  - `logs.enabled: true`
  - `logs.head_sampling_rate: 1` (log every request)
  - `logs.invocation_logs: false` (the app's own line replaces the platform line, which carries the URL; a failure before the app runs then leaves only a Workers Metrics count, so turn it on to diagnose such an outage)
  - `redact_query_string: true`
  - `traces.enabled: false` (stated so a platform default cannot enable tracing)
- Workers Logs is a short-lived diagnosis aid, not a record of truth. Dashboards, alerts and external export (OTLP, Logpush) are out of scope.

## Enforced by

- `scripts/gates/observability-config.test.ts`: fails if either environment's `observability` object differs from the list above. Change both together.
- `apps/api/src/observability.test.ts`: fails if a log line gains a field outside the allow-list or a request id is not echoed or replaced.

## Read more

- [Uptime runbook](../runbooks/uptime-runbook.md), [ADR-0019](../adr/0019-telemetry-endpoint.md), [security](security.md).
