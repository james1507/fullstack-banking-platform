# V2 feature matrix

Updated 12 November 2026. Status reflects executable implementation and tests, not planned filenames. This delivery is the M0–M5 increment; full V2 is **in progress**.

| Feature | Status | Priority | Owner module | Milestone | Evidence / remaining work |
|---|---|---|---|---|---|
| Atomic posting, immutable balanced ledger | EXISTS | P0 | transfers / migration 001 | M1 | `test_platform.py`; conservation, paired entries, rollback and mutation rejection |
| Exact idempotency, uncertain-outcome retry | EXISTS | P0 | transfers / typed client | M1/M3 | Same/changed key, terminal saved rejection, timeout UI; same-page retry retains key/payload |
| Auth, refresh rotation, ownership | EXISTS | P0 | security | M1 | Expiry, family reuse/concurrent refresh, Origin/IDOR tests; memory bearer |
| Multi-process posting/recovery | EXISTS | P0 | recovery tests | M1 | Four processes, 52 same-key requests, distinct-key overspend, forced pre/post-commit exit |
| Account lifecycle/type/status/daily limits | EXISTS | P1 | accounts | M2/M5 | Open zero/rename/close, freeze, concurrent limits/closure, own linked schedule guard, real UI |
| Roles and append-only audit | EXISTS | P1 | identity / operations | M2 | Server guards, mass assignment/IDOR, immutable audit, operator controls, auditor read-only UI |
| Beneficiaries | EXISTS | P1 | beneficiaries | M3 | Search/add/rename/archive/restore/duplicate guard; real browser add/use/archive/restore |
| Server review and printable receipt | EXISTS | P1 | transfer UI | M3 | Shared preview/posting checks, masked destination, estimate; stale freeze rechecked |
| Advanced history | EXISTS | P1 | reporting | M4 | Signed user/filter-bound keyset cursor, tie ordering, date/direction/reference/amount/account filters; V1 page API preserved |
| Reconciled CSV statements | EXISTS | P1 | reporting | M4 | Snapshot concurrency, immutable baseline, inclusive timezone dates, formula protection, BigInt-safe totals, actual download |
| Scheduled/recurring transfers and UI | EXISTS | P1 | scheduling | M5 | One-time/weekly/monthly, timezone/DST/month-end, maximum runs, versioned future edit/pause/resume/cancel; idempotent creation |
| Reliable worker | EXISTS | P1 | worker | M5 | SKIP LOCKED lease, token fencing, capped jittered retry, terminal business errors, shared posting; process-death tests |
| Transactional outbox / inbox | EXISTS | P1 | worker / inbox | M5/M7 | Money-transaction event creation, unique event dedupe, crash/redelivery tests, owner cursor/read states and real UI |
| Complete notification policy | EXISTS | P1 | notifications | M7 | Transfer, schedule and budget notifications with per-kind opt-out applied at delivery (event kept as SUPPRESSED); kind and unread-only inbox filters; account freeze/unfreeze and security (password change, device sign-out) notices, which cannot be muted |
| Profile preferences / security settings | DONE | P1 | identity | M7 | Display name/timezone editing, password change (rate-limited, signs out other devices), session list with device label and immediate revoke; MFA out of scope |
| Dashboard | EXISTS | P1 | pages / summary | M6 | Owned balances/counts/recent transfers, this-month spending with exact month-over-month trend, active schedule count and next run, six-month spending/income bar chart (exact BigInt scaling, screen-reader text per month) |
| Categories, analytics and budgets | DONE | P1 | analytics | M6 | Owner-scoped categories, per-user annotations, exact monthly user/account aggregate excluding own-account movement, monthly category budgets with 80%/100% inbox alerts via the outbox, Insights page |
| Operations center / incident UI | PARTIAL | P1 | operations | M8 | Account freeze/audit; Background jobs page with worker heartbeat, outbox/occurrence depth, dead-letter requeue (audited) and failed schedule list; operator-only Prometheus metrics; on-demand ledger reconciliation for operations/auditors. Dev incident UI pending |
| Incident regression evidence | EXISTS | P1 | tests / runbooks | M1/M5/M8 | Sixteen runbook scenarios, each naming a pytest node: process crash before/after commit, duplication, overspend, worker death/fencing, inbox ack loss, stale review, refresh reuse, DB outage, paused schedule, delivery failure → backoff → dead letter, audited requeue, stopped worker, ledger drift (balance edit, one-legged transfer), password guessing. A test fails if a named node disappears |
| Transfer templates | EXISTS | P2 | optional modules | M9 | Owner-scoped named templates (max 50, unique name), saved from a sender's receipt; using one only prefills the normal review-and-confirm transfer |
| Savings goals | EXISTS | P2 | optional modules | M9 | One goal per own open account (max 20); progress is that account's live balance, so no extra money state to reconcile; top-up link prefills a normal transfer from another own account |
| Support module | EXISTS | P2 | optional modules | M9 | Customer requests (optionally about a transfer they sent or received), staff/customer thread, OPEN/ANSWERED/CLOSED, operations queue oldest-first, staff reply sends a non-mutable inbox notice, max 5 open per customer, all actions audited |
| Vietnamese interface | PARTIAL | P2 | i18n | M11 | EN/VI switch in the top bar and on sign-in, saved to `users.locale` (DB check `en`/`vi`) and applied on sign-in; money and dates follow the language (1.150.000 ₫). Translated: app shell, sign-in, dashboard, shared cards and tables. Other pages still English (each falls back per string) |
| Migration/backup rehearsal | EXISTS | P0 | Alembic / scripts | M2/M4/M5 | Seeded V1 upgrade test and actual disposable restore preserve balances/posting counts |
| Local CI / screenshots / engineering docs | PARTIAL | P0 | delivery | M10 | Real checks/captures and current docs; GitHub Actions quality + compose E2E; accessibility E2E over every customer and operations page (accessible names, one h1, labelled fields, unique ids, lang); contract drift check (every served route documented, every documented route served); bundle budget in CI (first-visit JS ≤ 175 kB gzip, no chunk > 500 kB; secondary pages load on demand); API latency budget in the E2E job (p95 < 500 ms per endpoint, 4 concurrent clients); colour contrast pending |

`EXISTS` does not imply production certification, all possible interleavings, or implementation of adjacent backlog items. [Status](IMPLEMENTATION_STATUS.md), [test evidence](TEST_REPORT.md), [ADRs](ADR/001-incremental-upgrade.md).
