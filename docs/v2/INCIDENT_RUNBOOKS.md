# Tested incident reproductions

These are controlled local/test scenarios, not production outages. Most fault hooks exist only in test processes. Operators have Background jobs (worker heartbeat, queue depth, dead-letter requeue), Prometheus metrics and on-demand ledger reconciliation.

One fault can be injected into the running local stack: on Background jobs, **Fail notification delivery for 5 minutes** (development only, `INCIDENT_SIMULATION=true`). Watch the outbox count grow, each event retry with backoff (2–32 s) and land in the dead-letter list with `RETRY_EXHAUSTED` after five attempts; then **End incident** and **Requeue** each one (reason `TEST_INCIDENT`) and see it delivered. Start and stop are audited. Test: `tests/test_operations.py::test_simulated_delivery_incident_dead_letters_then_recovers`.

## Reproduction environment

Start the demo with `.env` and `make up`, then `./scripts/create-test-db.sh`. The following command runs all scenarios below against guarded `banking_test`; fixtures refuse a database name without `_test`. Interactive demo data is preserved.

```bash
docker compose run --rm --no-deps -v "$PWD/backend:/app" backend sh -c 'DATABASE_URL="${DATABASE_URL%/*}/banking_test" pytest tests/test_recovery.py tests/test_scheduling.py tests/test_platform.py tests/test_beneficiaries.py tests/test_accounts.py -q'
```

For individual investigation, replace the pytest file selection with the exact node ID in the table. Do not run two suites simultaneously against the same disposable database.

| Scenario / exact pytest node | Detection and triage | Expected behavior / mitigation | Cleanup |
|---|---|---|---|
| Duplicate processes: `tests/test_recovery.py::test_fifty_two_retries_across_four_processes` | Many same-key calls; inspect saved transfer IDs/counts | 52 calls, four processes, one effect. Unique DB claim is coordinator; retain original key | Fixture truncates only test DB |
| Concurrent overspend: `tests/test_recovery.py::test_distinct_keys_across_processes_cannot_overdraw` | 12 requests contend for 5,000,000 VND | Five successes/seven conflicts; sorted locked balances prevent overdraw | Test fixture |
| App death before commit: `tests/test_recovery.py::test_process_death_before_commit_rolls_back` | Child exits 86 during ledger insertion; response lost | No money/key survives; same-key retry completes. Avoid client-side balance restoration | Child joined; test fixture |
| Response lost after commit: `tests/test_recovery.py::test_process_death_after_commit_replays_saved_result` | Child exits 87 with no delivered receipt | Money remains posted once; original retry returns exact saved result. Inspect history/lookup if UI reloaded | Child joined; test fixture |
| Worker death/fencing: `tests/test_scheduling.py::test_process_death_reclaim_and_fenced_old_lease` | CLAIMED occurrence, expired lease; child exit before/after commit | Precommit rollback or saved atomic outcome. Reclaim after 60 seconds; same occurrence key and new token | Controlled test clock, no wall-time sleep; child joined |
| Inbox acknowledgment loss: `tests/test_scheduling.py::test_outbox_process_death_before_ack_recovers_without_duplicates` | Child exits 88 before outbox acknowledgment update | Inbox insert/ack rolls back together; reclaimed event delivers once. Never insert a second visible alert | Controlled clock; child joined |
| Stale review after freeze: `tests/test_beneficiaries.py::test_preview_is_read_only_and_freeze_is_rechecked` | Preview succeeded, subsequent commit sees frozen source | Commit rejects with ACCOUNT_NOT_ACTIVE; preview never guaranteed funds/status | Isolated fixture |
| Refresh reuse: `tests/test_platform.py::test_refresh_rotation_reuse_revokes_family` | Old cookie presented after rotation | Family revoked, later refresh rejected. Sign in again; do not disable reuse guard | Synthetic sessions reset by fixture |
| Temporary DB failure: `tests/test_accounts.py::test_database_unavailable_returns_safe_retryable_contract` | Injected connection failure, HTTP 503 + request ID | SERVICE_UNAVAILABLE; no SQL/credential leakage; retain original write key when outcome unknown | Monkeypatch auto-reverted |
| Paused/stale schedule: `tests/test_scheduling.py::test_pause_fences_claim_and_resume_skips_missed_slots` | Claim existed before pause, stale worker attempts to run | Schedule lock/token fence prevents posting. Resume selects next future slot, no burst catch-up | Controlled clock and fixture |
| Notification delivery down: `tests/test_operations.py::test_failing_delivery_backs_off_then_dead_letters_without_touching_money` | Delivery raises a database error every time; Background jobs shows rising outbox age, then a dead letter with `RETRY_EXHAUSTED` | Five attempts with 2/4/8/16/32 s backoff (plus jitter), then DEAD_LETTER, never claimed again; balances and ledger unchanged, no partial inbox entry | Fix the dependency, then requeue with a reason |
| Requeue after recovery: `tests/test_operations.py::test_dead_letter_is_visible_requeued_once_and_delivered` | Dead letter listed to OPERATIONS only (no user id); auditor and customer get 403 | Requeue needs `DEPENDENCY_RECOVERED`/`TEST_INCIDENT`, is audited, works once (second 409), delivers exactly one inbox entry | Audit row is permanent |
| Worker stopped: `tests/test_operations.py::test_heartbeat_staleness_and_metrics` | Heartbeat older than 60 s marked stale; "No live worker" on Background jobs; `moneta_worker_heartbeat_age_seconds` grows | Nothing runs schedules or notifications until a worker beats again; leases expire and are reclaimed (see worker death row) | Restart `worker`; stale rows age out after a day |
| Balance edited outside the ledger: `tests/test_reconciliation.py::test_direct_balance_edit_is_reported_with_exact_difference` | Reconciliation shows the account with stored vs ledger balance and the exact difference | Report only; nothing is corrected automatically. Stop the line and investigate who wrote the balance | Fixture restores data |
| One-legged transfer: `tests/test_reconciliation.py::test_one_legged_transfer_is_reported` | Reconciliation lists the transfer whose ledger legs do not sum to zero | The `balanced_transfer` trigger normally blocks this; the report proves detection if the trigger is bypassed | Fixture restores trigger and data |
| Password guessing: `tests/test_platform.py::test_rate_limit` | Eleventh sign-in from one IP within a minute returns 429 `RATE_LIMITED` | Shared by every API process through `rate_limit_hits` (`LOGIN_ATTEMPTS_PER_MINUTE`, default 10). nginx overwrites `X-Forwarded-For` with the client address and uvicorn trusts it only from private (Docker) addresses (`FORWARDED_ALLOW_IPS`), so each client gets its own bucket and cannot pick its address. A caller on the host using the loopback-only API port can still set one; deployments must expose the API only through the proxy. | Window expires after 60 s |

## Interactive triage

Start with the operator pages (sign in as `operator@example.test`):

1. **Background jobs** (`/ops/queues`): a "No live worker" warning means nothing is processing schedules or notifications; check `docker compose ps` and `docker compose logs --tail=100 worker`. Pending outbox age climbing with a live worker points at a delivery error; dead letters list their last error code.
2. **Reconciliation** (`/ops/reconciliation`, also for auditors): run it after any incident that touched money. "Ledger balanced" with money conserved means balances, ledger and transfers agree. Any mismatch or unbalanced transfer is a stop-the-line finding: do not correct balances by hand.
3. **Audit trail** (`/audit`): filter by action (for example `ACCOUNT_FROZEN`) or by target UUID to see who changed what, with request IDs that match API logs.
4. `GET /api/v1/ops/metrics` (operator token) gives the same queue, occurrence and heartbeat numbers in Prometheus text.

Then inspect health readiness, the customer's own transfer history, schedule occurrence state/error/attempts and inbox. HTTP logs carry current request ID; schedule UI/API exposes the stable occurrence correlation ID. Worker logs identify job UUID, which links to stored request ID.

A completed transfer must never be edited/deleted to recover a UI timeout. Business rejection is terminal for that occurrence; fix the cause for future slots or create a deliberate new intent. A DEAD_LETTER outbox row means delivery exhausted; money is unaffected. Once the cause is fixed, requeue it from Background jobs with an audited reason (`DEPENDENCY_RECOVERED` or `TEST_INCIDENT`); delivery is idempotent per event, so a requeue cannot create a second inbox entry. Failed schedule occurrences are shown there but cannot be re-run, because that would move money; do not invent a fresh transfer key to retry a completed occurrence.

## Actual issues found during this increment

- Adding navigation exposed mobile horizontal overflow and later a desktop sign-out control below a fixed sidebar. Native horizontal/vertical scrolling restored access; real browser journeys cover viewport bounds and logout.
- Expanded E2E suite made redundant login calls and hit the unchanged ten-per-minute protection. Tests now reuse the UI login response token; they read its JSON before navigating away. Production rate limits were not weakened.
- An early worker clock test treated legitimate pending outbox delivery as an unexpected schedule execution. The assertion now checks the occurrence queue directly and separately verifies postings.

Slow queries, deadlock retry under induced DB deadlock, burst load, connection-pool saturation under real concurrency, transient proxy failures, public deployment rollback and notification-backlog dashboards are pending; an injected 503 test does not prove their resolution.
