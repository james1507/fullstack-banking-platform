# SLO targets and instrumentation

No production deployment, production traffic or measured availability SLO exists. A local latency budget is measured on every E2E run (below). Test timings in [TEST_REPORT.md](TEST_REPORT.md) are suite timings, not request-performance measurements.

| Signal | Current instrumentation | Target / interpretation |
|---|---|---|
| Request error/latency | Structured method, path, status, duration_ms and generated request_id; Compose logs | p95 < 500 ms per endpoint under the declared local workload; enforced by `scripts/measure-latency.py` |
| API readiness | `/health/ready` checks DB connection + Alembic head; liveness separate | Must be ready before frontend/worker startup; no availability percentage claimed |
| Transfer integrity | Paired immutable ledger; on-demand reconciliation (`/ops/reconciliation`) compares balances, ledger sums and per-transfer legs | No accepted imbalance; reconciliation is run by people, there is no scheduled alert |
| Occurrence queue | Due/available time, state, attempts, lease token/expiry, error code, correlation ID stored | Future target: due run starts within 5s on idle local stack; real E2E verifies eventual outcome within 25s, not p95 |
| Outbox/inbox | Durable event status, retry availability, dedupe and notification record | Future target: local delivery within 5s; no delivery-latency distribution measured |
| Worker logs | Job ID, table/stage, handled status; sanitized retry/unavailable codes | Relate ID to occurrence/event request ID in DB; worker heartbeat table (stale after 60 s); no trace collector |

Use `docker compose logs --tail=100 backend worker` to inspect current logs. Do not log credentials, raw cookies, request bodies or SQL parameters. Completed-response replay links original saved result; HTTP request header still identifies each new attempt.

Implemented: operator-only Prometheus text at `GET /api/v1/ops/metrics` (outbox and occurrence counts by state, oldest pending age, worker heartbeat age) and the Background jobs page. **Not implemented**: OpenTelemetry traces, alert rules, production paging and load tests beyond the small local budget and abuse scenarios below. Nothing scrapes the metrics endpoint in the local stack.

## Frontend budget

`npm run check:bundle` (run in CI after `vite build`) fails when the JavaScript a first visit downloads exceeds 175 kB gzip, or any chunk exceeds 500 kB. On 17 December 2026 it was 155 kB (app 20 kB + vendor 135 kB). The Vietnamese interface then raised it to 173.6 kB because the dictionary was bundled for every visitor; loading the dictionary only for Vietnamese readers (its own 18 kB chunk) brought it back to 155.8 kB. Raise the budget only with a reason in the commit.

## API latency budget

`scripts/measure-latency.py` runs at the end of `scripts/test-e2e.sh`, against the disposable E2E stack through nginx: 4 concurrent clients × 25 rounds of dashboard summary, accounts, a 20-row history page, the monthly report and a 1 VND transfer with a fresh idempotency key. It fails when any endpoint's p95 exceeds 500 ms. This is a regression tripwire for one laptop or CI runner, not a capacity claim.

Measured 17 December 2026 (Docker Desktop, Apple silicon):

| Endpoint | n | p50 ms | p95 ms | max ms |
|---|---|---|---|---|
| GET /dashboard/summary | 100 | 18.4 | 24.2 | 39.8 |
| GET /accounts | 100 | 15.6 | 21.7 | 49.6 |
| GET /transfers | 100 | 17.0 | 23.9 | 109.5 |
| GET /analytics/monthly | 100 | 20.7 | 27.6 | 93.2 |
| POST /transfers | 100 | 34.1 | 43.9 | 104.0 |

All four clients post from the same account, so transfers contend for the same row locks.

## Abuse scenarios under load

`scripts/abuse-load.py` runs after the latency budget in `scripts/test-e2e.sh`, on the same disposable stack through nginx. Each scenario comes from a threat-model row and fails the run when its check fails:

| Threat | Scenario | Check |
|---|---|---|
| Resource exhaustion | 8 threads signed in as Bob loop over a 50-row search, a one-year statement summary and the monthly report while Alice runs 15 rounds of the latency workload | No 5xx; Alice's p95 per endpoint < 500 ms |
| Double spend by replay | 20 concurrent identical transfers with one idempotency key | One transfer id; Alice's balance drops by the amount once |
| Password guessing | 150 concurrent wrong passwords for Alice (30 at a time), last because it fills the sign-in bucket | Only 401/429; at least one 429; 401s ≤ the stack's limit (100/min on the E2E stack) |

Measured 17 December 2026 (Docker Desktop, Apple silicon):

- Read flood: 596 attack requests, all 200. Alice's p95 rose from about 25 ms to 47–83 ms for reads and from 47 ms to 99 ms for transfers, well inside the budget. Nothing throttles authenticated reads; this shows headroom on one laptop, not a quota.
- Replay storm: 20 × 201 with the same transfer id; 7 VND moved once.
- Guessing flood: 85 × 401 and 65 × 429. The earlier sign-ins in the run used the other 15 of the 100 slots, so exactly 100 attempts were checked in the minute.
