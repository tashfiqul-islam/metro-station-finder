# Observability

Read when: adding or reading logs, traces or request signals, changing Workers Logs settings, or diagnosing a failure.

## Rules

- Say which event happened, which stage failed and what proves recovery. Keep the provider's answer, the app's result and what the user saw apart. Record missing data as Unknown; never invent dashboards, trace ids, retention or health claims.
- Use made-up fixtures and safe identifiers. Never paste a URL that carries a credential.
- Every `/api/*` response carries `x-request-id`: a client value matching `^[A-Za-z0-9_-]{8,64}$` is echoed, anything else is replaced by a UUID. Each request writes one JSON line. The `LogLine` type in `apps/api/src/app.ts` is the allow-list, so query strings, headers, bodies, cookies and error messages are never logged.
- `apps/api/wrangler.jsonc` writes the same `observability` object in full for production and for `env.preview`, so no platform default can change it:
  - `enabled: true`
  - `logs.enabled: true`
  - `logs.head_sampling_rate: 1` (log every request)
  - `logs.invocation_logs: false` (Cloudflare's own line carries the URL; a failure before the app starts then shows only in Workers Metrics, so turn it on to diagnose one)
  - `redact_query_string: true`
  - `traces.enabled: false`
- Workers Logs keeps lines for a few days: a diagnosis aid, not a record. New instrumentation, dashboards, alerts and external export need ticket scope.

## Enforced by

- `scripts/gates/observability-config.test.ts`: either environment's object differs from the list above. Change both together.
- `apps/api/src/observability.test.ts`: a log line gains a field, or a request id is not echoed or replaced.

## Read more

- [Uptime runbook](../runbooks/uptime-runbook.md), [ADR-0019](../adr/0019-telemetry-endpoint.md), [security](security.md).
