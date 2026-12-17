# V2 API contracts

All paths below start with `/api/v1`. Existing [V1 contracts](../api-contract.md) remain supported. Generated OpenAPI at `/docs` is the complete current schema. `backend/tests/test_contract_docs.py` fails when a served route is missing from this file or the V1 table, or when a documented path is no longer served (paths only, not methods or bodies). Money writes accept strict positive integer VND up to `9007199254740991`; strings, booleans, fractions and unknown input fields are rejected. Existing transfer response JSON is preserved for exact replay.

New customer routes require CUSTOMER and object ownership. Unknown/unowned object returns 404 where applicable. OPERATIONS may freeze/unfreeze; OPERATIONS/AUDITOR may read audit events. No request can assign role, ownership or balance.

| Method | Path | Actual behavior |
|---|---|---|
| POST | `/accounts` | Name + CHECKING/SAVINGS; zero-balance owned account, 201 |
| PATCH | `/accounts/{id}` | Name and/or nullable positive daily outgoing limit |
| POST | `/accounts/{id}/close` | `{ "confirmed": true }`; zero balance, no owner's active/paused linked plans |
| GET/POST | `/beneficiaries` | Search/include_archived (max 100 rows); add nickname + destination UUID |
| PATCH/DELETE | `/beneficiaries/{id}` | Rename / archive; returns saved record, no historical deletion |
| POST | `/beneficiaries/{id}/restore` | Revalidate destination and unique active owner/destination |
| POST | `/transfers/preview` | Same payload as transfer; validated estimate, masked destination; no claim/posting |
| GET | `/transfers/lookup-by-key?key=...` | Own completed `{status_code,response}`; absent result 404 means retry original safely |
| GET | `/transfers/search` | Fixed newest-first keyset search; existing page endpoint preserved |
| GET | `/accounts/{id}/statement/summary` | Reconciled totals and metadata; decimal-string VND |
| GET | `/accounts/{id}/statement` | Owner-scoped, audited UTF-8 CSV attachment |
| GET/POST | `/scheduled-transfers` | Owned plans newest first, keyset paged (`limit` 1–100, default 50, `before` schedule UUID, optional `status`) / create validated plan without debit, 201 |
| GET | `/scheduled-transfers/{id}` | Plan + occurrence outcomes newest first, keyset paged (`limit` 1–100, default 50, `before` occurrence UUID of this plan) |
| PATCH | `/scheduled-transfers/{id}` | Full future definition plus current `version`; cannot edit claimed run |
| POST | `/scheduled-transfers/{id}/{pause,resume,cancel}` | `{ "version": 1, "confirmed": true }`; stale version 409 |
| GET | `/notifications` | Owner-only keyset inbox; `cursor`, `page_size` 1–50, optional `kind` (`TRANSFER_POSTED`, `SCHEDULE_OUTCOME`, `BUDGET_THRESHOLD`, `ACCOUNT_STATUS`, `SECURITY`; unknown kind 422) and `unread=true`. `unread_count` is always the unfiltered total. `title` and `body` are written once, at delivery, in the recipient's `locale` at that moment (`en` or `vi`); changing language later does not rewrite delivered items |
| GET | `/transfer-templates` | Own templates ordered by name |
| POST | `/transfer-templates` | `{name, source_account_id, destination_account_id, amount_vnd, memo}`; source must be own and not closed, destination open; 409 `TEMPLATE_EXISTS` (case-insensitive name) / `TEMPLATE_LIMIT` (50); recipient-lookup rate limit |
| DELETE | `/transfer-templates/{id}` | Own template only; 204 |
| GET | `/savings-goals` | Own goals with `account_name`, `account_status`, live `balance_vnd`, `reached` |
| POST | `/savings-goals` | `{account_id, name, target_vnd, target_date?}`; own non-closed account; 409 `GOAL_EXISTS` (one per account) / `GOAL_LIMIT` (20) |
| DELETE | `/savings-goals/{id}` | Own goal only; 204; the account and its money are untouched |
| PATCH | `/auth/me` `{locale}` | Interface language `en` or `vi` (also stored with a database check); returned on `GET /auth/me` |
| GET/POST | `/support/tickets` | Customer: own requests / open `{subject, category: TRANSFER\|ACCOUNT\|OTHER, body, transfer_id?}`; transfer must be one they sent or received; 409 `TOO_MANY_OPEN_TICKETS` (5) |
| GET | `/support/tickets/{id}` | Own request with messages (`from_staff`, never staff identity) |
| POST | `/support/tickets/{id}/messages`, `/support/tickets/{id}/close` | Customer reply sets OPEN; closed → 409 `TICKET_CLOSED`; close idempotent |
| GET | `/ops/support/tickets?status=` | OPERATIONS queue, oldest update first, with `customer_name` |
| GET/POST | `/ops/support/tickets/{id}`, `/ops/support/tickets/{id}/messages`, `/ops/support/tickets/{id}/close` | Staff reply sets ANSWERED and queues a `SUPPORT` inbox notice |
| POST | `/notifications/{id}/read` | Idempotent mark-read; returns notification |
| POST | `/notifications/read-all` | Own unread rows only; returns `{updated: count}` |
| POST | `/ops/accounts/{id}/{freeze,unfreeze}` | OPERATIONS; reason CUSTOMER_REQUEST/RISK_REVIEW/TEST_INCIDENT; audited |
| GET | `/audit/events` | OPERATIONS/AUDITOR; limit 1–100, optional `before` event UUID (keyset), `action` (`^[A-Z_]{1,50}$`) and `target_id` UUID filters that combine with the cursor |

## Search and statements

Search accepts `account_id`, `direction=INCOMING|OUTGOING`, `reference`, `date_from`, `date_to`, `min_amount`, `max_amount`, `status=SUCCEEDED`, `page_size`, `cursor`. A date range requires both dates. Cursor signature binds user, filters and timezone; changes require starting without a cursor. Response: `{items,next_cursor,page_size}`. No arbitrary column/order expression, category filter or destination search is currently exposed.

Statements require inclusive `date_from` and `date_to`; optional IANA `timezone` defaults to user setting. Maximum 366 days / 5,000 entries. New account dates earlier than creation are zero; overlapping dates use the effective account creation time. A statement summary has these fields (illustrative values, not a captured response):

```json
{
  "account_id": "00000000-0000-4000-8000-000000000001",
  "account_number": "DEMO-100001",
  "date_from": "2026-11-01", "date_to": "2026-11-12",
  "timezone": "Asia/Ho_Chi_Minh", "effective_from": "2026-11-12T00:00:00Z",
  "money_encoding": "decimal-string-vnd",
  "opening_balance_vnd": "5000000", "closing_balance_vnd": "4850000",
  "total_debit_vnd": "150000", "total_credit_vnd": "0", "row_count": 1
}
```

CSV includes ACCOUNT, PERIOD, OPENING, TRANSFER and CLOSING records with exact running balance and UTC/local timestamps. Frontend parses summary amounts with BigInt, never Number.

## Categories and analytics

`GET/POST /categories`, `PATCH/DELETE /categories/{id}`: owner-scoped, case-insensitive unique names (1–50 chars), at most 100 listed. Deleting a category removes its annotations; transfers return to Uncategorized. Another user's category returns 404.

`PUT /transfers/{id}/category` with `{category_id}` (or `null` to clear): annotation is keyed by (user, transfer), so sender and recipient categorise the same transfer independently. The transfer must be visible to the caller and the category owned, otherwise 404. Transfer facts are never modified.

`GET /analytics/monthly?month=YYYY-MM[&account_id][&timezone]`: one query snapshot over the calendar month in the given (or profile) timezone. Each transfer is classified against the perspective scope (one owned account, or all owned accounts): out of scope to a non-owned account = `SPENDING`, into scope from a non-owned account = `INCOME`, otherwise `INTERNAL` (never spending/income). Money fields are decimal strings (`net_vnd` may be negative). Response includes per-category totals and the latest 100 classified items with their `category_id`. More than 5,000 transfers returns `422 ANALYTICS_LIMIT_EXCEEDED`.
| GET | `/analytics/trend?months=6` | Customer: `[{month, spending_vnd, income_vnd}]` oldest first, `months` 1–12 ending with the current month in the user's timezone, zero-filled; same spending/income rule as monthly (own-account moves excluded) |

`PUT /categories/{id}/budget` with `{limit_vnd}` (1 to 2^53−1) sets or replaces a monthly limit; `DELETE` removes it. Budget spending counts only transfers this user tagged with the category that leave their own accounts for a non-owned account, in the calendar month of the user's profile timezone. When tagging a transfer or setting a limit brings that month to 80% or 100%, one `budget_alerts` row per budget/month/threshold is written with an outbox event `BUDGET_THRESHOLD` in the same transaction; the worker delivers it to the inbox. The budget row is locked during evaluation, so concurrent taggings cannot skip a threshold. Raising a limit after an alert does not re-arm that month's threshold. `GET /analytics/monthly` returns `budgets: [{category_id,name,limit_vnd,spent_vnd}]`.

## Profile, password and sessions

Access tokens carry `sid` (the refresh family). Every request checks that family still has a live refresh row, so revoking a session or changing the password stops its access token immediately rather than at expiry. Tokens without `sid` are rejected.

`PATCH /auth/me` accepts `display_name`, IANA `timezone` and `muted_notification_kinds` (`TRANSFER_POSTED`, `SCHEDULE_OUTCOME`, `BUDGET_THRESHOLD`); role, email and unknown fields return 422. Muted kinds are skipped by the outbox consumer at delivery: the event row ends as `SUPPRESSED` and no inbox entry is created. `ACCOUNT_STATUS` (freeze/unfreeze by operations), `SECURITY` (password change, device sign-out) and `SUPPORT` (staff reply) are not mutable; they point at the immutable audit event and are queued only for customers.

`POST /auth/password` with `{current_password, new_password}` (12–128 chars, must differ): wrong current password returns 403, more than five attempts a minute 429. Success returns 204, keeps the caller's session and revokes all others.

`GET /auth/sessions` lists live sessions (`id`, `user_agent`, `created_at`, `last_active_at` = last rotation, `expires_at`, `current`). `DELETE /auth/sessions/{id}` revokes one (404 if not yours or already signed out); `POST /auth/sessions/revoke-others` returns `{revoked}`. All changes are audited without secrets.

## Operations queues and metrics (OPERATIONS role)

`GET /ops/queues`: outbox and occurrence counts by state, age of the oldest undelivered notification, workers seen in the last 24 hours (`stale` after 30 s without a heartbeat), latest 50 dead-lettered notifications and latest 50 permanently failed occurrences, and `incident`: `null` where simulation is off, else `{active_until}` (null when no incident runs). No owner IDs or message bodies are returned.

`POST /ops/outbox/{id}/requeue` with `{reason: DEPENDENCY_RECOVERED|TEST_INCIDENT}` moves a `DEAD_LETTER` event back to `PENDING` with attempts reset; any other state returns 409. Delivery is idempotent per event, so a requeue cannot create a second inbox entry. Audited with reason and kind. Failed schedule occurrences are listed but deliberately cannot be re-run here, since that would move money.

Development only (`INCIDENT_SIMULATION=true`, refused at startup together with `COOKIE_SECURE=true`; otherwise these routes return 404): `PUT /ops/incidents/notification-delivery` with `{minutes: 1–10}` makes the worker fail every notification delivery until then, through the normal retry, backoff and dead-letter path (`last_error_code` `SIMULATED_INCIDENT`); calling it again replaces the end time. `DELETE /ops/incidents/notification-delivery` ends it early. Both are operator-only and audited (`INCIDENT_STARTED` with minutes, `INCIDENT_STOPPED`). Transfers, balances and the ledger are untouched; recovery is the usual requeue.

`GET /ops/metrics` returns Prometheus text (`moneta_outbox_events{state}`, `moneta_schedule_occurrences{state}`, `moneta_outbox_oldest_pending_seconds`, `moneta_worker_heartbeat_age_seconds{worker}`); it requires an operator bearer token, so a scraper needs one.

`GET /ops/reconciliation` (OPERATIONS or AUDITOR): `{checked_at, ok, conserved, account_count, transfer_count, money_encoding, total_balance_vnd, total_opening_vnd, mismatch_count, mismatches[≤50]: {account_id, account_number, balance_vnd, expected_vnd, difference_vnd}, unbalanced_transfers[≤50]: {transfer_id, reference, entry_count}}`. `expected = opening + credits − debits`; `difference = balance − expected` (signed decimal string). Each run writes a `RECONCILIATION_RUN` audit event with counts only.

## Scheduling

Creation also requires `Idempotency-Key` (8–100 ASCII letters/digits/underscores/hyphens). Same user/key/input replays the original creation response, including after the first due time; changed input is 409. API and UI keep this key separate from the later occurrence posting key.

Actual request shape (choose a future local date within 366 days):

```json
{
  "source_account_id": "00000000-0000-4000-8000-000000000001",
  "destination_account_id": "00000000-0000-4000-8000-000000000002",
  "amount_vnd": 200000, "memo": "Monthly fictional plan",
  "timezone": "Asia/Ho_Chi_Minh", "starts_local": "2026-12-10T09:00:00",
  "recurrence": "MONTHLY", "max_runs": 12
}
```

`starts_local` must have no offset; timezone is separate. ONCE requires max_runs 1. First run is future/at most 366 days away; total attempted terminal runs 1–120. Funds are checked at execution, not reserved at creation. [ADR 003](ADR/003-scheduled-posting-and-delivery.md) defines DST, month-end, downtime and pause policies. Occurrences expose ID, due time, state, attempt count, transfer ID, sanitized last error and request ID. A FAILED_PERMANENT business outcome cannot later debit under the same occurrence identity. Cancellation preserves already posted transfers.

## Errors and compatibility

Envelope remains `{error:{code,message,details,request_id}}`. Header `X-Request-ID` is the current request; a replayed business-error body keeps the original ID.

New stable codes include `ACCOUNT_NOT_ACTIVE`, `ACCOUNT_NOT_EMPTY`, `ACCOUNT_HAS_SCHEDULES`, `TRANSFER_LIMIT_EXCEEDED`, `TRANSFER_LIMIT_INVALID`, `RECIPIENT_UNAVAILABLE`, `BENEFICIARY_EXISTS`, `INVALID_CURSOR`, `INVALID_LOCAL_TIME`, `INVALID_SCHEDULE_START`, `INVALID_RECURRENCE`, `STALE_VERSION`, `SCHEDULE_BUSY`, `SCHEDULE_TERMINAL`, `INVALID_SCHEDULE_STATE`, `SCHEDULE_NOT_FOUND`, `NOTIFICATION_NOT_FOUND`. See source for exact statement validation codes. Transient connection/pool failures return sanitized `503 SERVICE_UNAVAILABLE`. Unknown money outcomes must retain original key/payload; absence from lookup is not proof no in-flight commit exists.

Current limitations: none beyond the documented caps. No alternate contracts are silently advertised as live.
