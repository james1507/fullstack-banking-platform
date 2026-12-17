# SLO targets and instrumentation

No production deployment, production traffic, measured availability SLO or latency benchmark exists. Test timings in [TEST_REPORT.md](TEST_REPORT.md) are suite timings, not request-performance measurements.

| Signal | Current instrumentation | Target / interpretation |
|---|---|---|
| Request error/latency | Structured method, path, status, duration_ms and generated request_id; Compose logs | Future target: p95 interactive request <500ms under a declared local workload; unmeasured |
| API readiness | `/health/ready` checks DB connection + Alembic head; liveness separate | Must be ready before frontend/worker startup; no availability percentage claimed |
| Transfer integrity | Paired immutable ledger; on-demand reconciliation (`/ops/reconciliation`) compares balances, ledger sums and per-transfer legs | No accepted imbalance; reconciliation is run by people, there is no scheduled alert |
| Occurrence queue | Due/available time, state, attempts, lease token/expiry, error code, correlation ID stored | Future target: due run starts within 5s on idle local stack; real E2E verifies eventual outcome within 25s, not p95 |
| Outbox/inbox | Durable event status, retry availability, dedupe and notification record | Future target: local delivery within 5s; no delivery-latency distribution measured |
| Worker logs | Job ID, table/stage, handled status; sanitized retry/unavailable codes | Relate ID to occurrence/event request ID in DB; worker heartbeat table (stale after 60 s); no trace collector |

Use `docker compose logs --tail=100 backend worker` to inspect current logs. Do not log credentials, raw cookies, request bodies or SQL parameters. Completed-response replay links original saved result; HTTP request header still identifies each new attempt.

Implemented: operator-only Prometheus text at `GET /api/v1/ops/metrics` (outbox and occurrence counts by state, oldest pending age, worker heartbeat age) and the Background jobs page. **Not implemented**: OpenTelemetry traces, alert rules, latency percentiles, production paging and load/performance reports. Nothing scrapes the metrics endpoint in the local stack.

## Frontend budget

`npm run check:bundle` (run in CI after `vite build`) fails when the JavaScript a first visit downloads exceeds 175 kB gzip, or any chunk exceeds 500 kB. On 17 December 2026 it was 155 kB (app 20 kB + vendor 135 kB). Raise the budget only with a reason in the commit.
