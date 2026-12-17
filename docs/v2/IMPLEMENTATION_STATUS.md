# V2 implementation status

Updated 12 November 2026. Current delivery: **M0–M5 increment**. Overall V2 remains **in progress**. Repository branch `feat/v2-expansion`; starting commit `ec70182`; implementation and publication commits are recorded in Git history.

## Milestone completed

- M0: actual V1 audit, risk/gap matrix and baseline run before application changes.
- M1: independent-process money/idempotency tests; forced death before/after commit.
- M2: account lifecycle, type/status, daily limits, roles, immutable audit and operator/auditor UI.
- M3: owner-scoped beneficiaries, masked server preview, commit revalidation, safe retry and receipt printing.
- M4: signed keyset history, timezone dates, immutable funding baseline and repeatable-read reconciled CSV statements with exact aggregate strings.
- M5: one-time/weekly/monthly plans, idempotent creation, versioned future edit/pause/resume/cancel, fenced worker leases, bounded retries, shared atomic posting, transactional outbox, deduplicated inbox/read state and real UI.

M7 inbox delivery was pulled forward because it completes schedule-outcome visibility. Remaining M7 settings/policies are not complete. G0/G1 passed; product evidence exists for these slices. Full G2/G3/G4 release gates are not claimed.

## Source code changes

Preserved V1 files/routes and existing dependency set. Added domain modules/pages/tests and additive migrations: 002 lifecycle/roles/audit; 003 beneficiaries; 004 immutable reporting baseline/index; 005 schedules/occurrences/outbox/inbox. New worker service shares the backend image. Backup/restore scripts use PostgreSQL tools and an isolated restore DB. [Architecture](ARCHITECTURE.md) and [ADRs](ADR/003-scheduled-posting-and-delivery.md) explain boundaries/policies.

## Verified checks

**134 backend tests, 70 frontend tests, ten Chromium E2E journeys and 36 parity cases passed. Backend application line coverage: 95%.** Integrated `CAPTURE_V2=1 make ci` exited 0; final UI and calendar-boundary follow-ups also passed. [TEST_REPORT.md](TEST_REPORT.md) distinguishes exact commands/results, previous failures and fixes. Final startup rebuilt current code, readiness at migration 005. Remote GitHub Actions: NOT RUN.

## Invariants and security evidence

Ordered account locks and shared posting preserve nonnegative balances, conservation, paired immutable entries and exact scoped replay. Worker and API both check active CUSTOMER/ownership/status/limits. Schedule lock and lease token serialize lifecycle/execution; money and occurrence acknowledgment commit atomically. Event ID deduplicates inbox delivery. Statements use one repeatable snapshot and immutable seed baseline. Object/role denial, CSV injection, V1 upgrade and actual backup restore have regression evidence. Tests are evidence for exercised cases, not formal proofs.

## Backward compatibility

Original auth, accounts, POST transfer, page history, receipt and summary routes retained. Saved historical transfer JSON not rewritten. Interactive database migrated additively; no reset or demo transfer was performed during upgrade. Seeds preserve existing balances. New aggregate statement contract uses strings; V1 unsafe aggregate now rejects instead of rounding.

## Known issues / tradeoffs

- M6 categories/analytics/budgets, remaining M7 profile/security/preferences, M8 job/requeue/incident dashboards/metrics, optional M9 and complete M10/M11 remain pending.
- Inbox currently delivers transfer/schedule events only; no notification preference opt-out yet.
- Schedule list latest 200, occurrence history latest 50; one overdue attempt then next future slot, no catch-up burst. First date within 366 days, up to 120 terminal runs.
- Login/recipient limits are process-local. Local runtime DB role is privileged; no production deployment, MFA or secret-management claim.
- Same-page transfer/schedule retry retains original intent. Reload can lose recovery draft; inspect server history/plans before creating another intent.
- No worker heartbeat, metrics endpoint, load-test report, PDF statement or full WCAG audit. Chromium/ARM64 only tested locally; remote Linux execution pending.
- One supplemental browser run showed an unexplained 231-second input-action stall; unchanged full rerun passed all ten. No timeout relaxation; evidence/limits recorded in test report.
- Upstream build/deprecation warnings documented in test report. No dependency update was mixed into the feature change.

## M6 slice (8 December 2026)

Migration 006 adds `categories` and `transfer_annotations`; [analytics module](../../backend/app/analytics.py) and Insights page (`/analytics`). Tests: perspective/own-account exclusion, sender/recipient independence, IDOR on categories/annotations/accounts, rename/clear/delete cascade, aggregates beyond 2^53 and month/timezone validation. Local checks: 138 backend (coverage 95%), 72 frontend unit, existing ten Chromium E2E journeys (no Insights E2E journey yet; tagging verified manually on the running stack). Budgets and threshold events not started.

## M6 budgets (8 December 2026)

Migration 007 adds `budgets` and `budget_alerts`. Threshold events reuse the outbox/inbox path (`BUDGET_THRESHOLD`). Tests cover 80%/100% alerts, no duplicate on re-tagging, own-account movement excluded, inbox delivery by the real worker tick, owner scope, limit validation, immediate alert when lowering a limit, and a deterministic concurrent-tagging test that fails if the budget row lock is removed. Local checks: 141 backend (coverage 95%), 73 frontend unit, ten Chromium E2E. Verified manually on the running stack: setting a budget below current spending produced an inbox alert.

## Dashboard KPIs (8 December 2026)

Overview adds two customer-only KPI cards reusing `GET /analytics/monthly` and the schedule list: spending this month with a BigInt month-over-month trend (rounded half away from zero), and active schedules with the next run. No backend change. Tests: month rollover, trend rounding beyond 2^53, KPI rendering; 75 frontend unit, ten Chromium E2E.

## M7 settings (8 December 2026)

Migration 008 adds session device labels, per-user muted notification kinds and the `SUPPRESSED` outbox state. Access tokens are bound to their refresh family (`sid`), making revoke and password change immediate. New Settings page (all roles; notification switches for customers). Tests: immediate revoke of another device's live token and refresh cookie, cross-user revoke denial, tokens without or with a dead `sid`, password change keeps the current session only, wrong-password rate limit, profile validation and mass-assignment, muted delivery. Local checks: 147 backend (coverage 96%), 78 frontend unit, ten Chromium E2E; revoke verified manually on the running stack. Sessions created before migration 008 show as "Unknown device".

## M8 operations (8 December 2026)

Migration 009 adds `worker_heartbeats`; the worker upserts every 5 s. New operator-only queue view, dead-letter requeue and Prometheus metrics, plus a Background jobs page. Tests: role denial for customer/auditor, requeue only from DEAD_LETTER then delivered once, audit reason, heartbeat upsert/staleness/24 h window, metrics format and auth. Local checks: 149 backend, 80 frontend unit, ten Chromium E2E; live worker heartbeat and metrics verified on the running stack.

## M8 ledger reconciliation (8 December 2026)

`GET /ops/reconciliation` (operations and auditors) checks, in one repeatable-read snapshot, every balance against opening baseline + credits − debits, every transfer for exactly one matching debit and credit, and that total balances equal total openings. Read-only apart from a `RECONCILIATION_RUN` audit row; new Reconciliation page runs it on demand. Tests: clean ledger for both roles, customer 403, direct balance edit reported with exact difference and audited, one-legged transfer (pair trigger bypassed) reported as unbalanced and as an account mismatch. Local checks: 152 backend, 82 frontend unit, ten Chromium E2E; balanced result verified on the running stack.

## M7 inbox filters (11 December 2026)

`GET /notifications` accepts `kind` and `unread=true`; the badge count stays unfiltered. The inbox page has a kind select and an "Unread only" switch, and resets to the first page when a filter changes so a cursor from another filter is never reused. Tests: per-kind filtering, unread-only after reading one, unknown kind 422, query string only carries set filters, UI sends filters from page one. Local checks: 153 backend, 84 frontend unit, ten Chromium E2E; filters verified on the running stack.

## M7 account and security notices (11 December 2026)

Freeze/unfreeze, password change, single-device sign-out and "sign out other devices" (only when something was revoked) queue an outbox event in the same transaction as their audit row; the worker renders the inbox text from that immutable audit event. These kinds cannot be muted and are only queued for customers. Inbox filter and "View details" links cover the new kinds. Tests: freeze reason wording, unfreeze, mute attempts rejected and other mutes not applied, security notices in order with no notice for an empty revoke, no outbox rows for staff. Local checks: 156 backend, 85 frontend unit, ten Chromium E2E; freeze/unfreeze delivered by the live worker.

## M9 transfer templates (11 December 2026)

Migration 010 adds `transfer_templates` (amount and distinct-account checks, case-insensitive unique name per user). Customers save a template from the receipt of a transfer they sent and use it from a new Templates page; using one opens New transfer with source, recipient, amount and memo prefilled, and the normal review, idempotency key and confirmation still apply. Templates never move money themselves. Create/delete are audited. Tests: owner scoping, name trimming and uniqueness, exact max-safe amount, foreign source / unknown or same destination / bad input rejected, staff 403, limit, no transfer created; prefill link and URL prefill validation in the UI. Local checks: 159 backend, 89 frontend unit, ten Chromium E2E; save and use verified on the running stack.

## M9 savings goals (11 December 2026)

Migration 011 adds `savings_goals` (unique account, target 1..2^53−1, optional date). A goal stores only a target; progress is read from the linked account's balance, so there is no second money state and nothing new to reconcile. One goal per account prevents counting the same money twice. New Savings goals page with BigInt-safe percentages; "Add money" prefills New transfer from another active own account and is hidden when none exists. Create/delete audited. Tests: progress follows a real transfer, duplicate account 409, owner scoping, validation, closed account, limit, staff 403; UI percent precision, top-up link, account choice and target validation. Local checks: 162 backend, 93 frontend unit, ten Chromium E2E; created and viewed on the running stack.

## Audit trail paging and filters (11 December 2026)

`GET /audit/events` gains `action` and `target_id` filters that combine with the existing keyset cursor. The Audit page now pages 50 at a time (older/newer), filters by action or target UUID with local validation, restarts paging when filters change, and shows each event's safe metadata. Tests: filtered keyset paging returns the same rows as one filtered call, target filter order, bad filter values 422; UI paging cursors, Newer/Older states, filter validation and reset. Local checks: 163 backend, 95 frontend unit, ten Chromium E2E; filter verified on the running stack as the auditor.

## M9 support (11 December 2026)

Migration 012 adds `support_tickets` and `support_messages`. Customers open a request (optionally about a transfer they sent or received, linked from its receipt), reply, and close it; operations work a queue ordered oldest-first, reply and close. Ticket rows are locked for each message; statuses move OPEN ⇄ ANSWERED → CLOSED; closed requests reject replies. A staff reply queues a `SUPPORT` inbox notice through the existing audit + outbox path. Customers never see staff identities. All actions audited. Tests: full thread and status flow with worker-delivered notice, privacy across customers, validation, role denial, receiver may attach a transfer, open-ticket limit; UI receipt-linked request, malformed link ignored, staff reply path, closed state. Local checks: 167 backend, 99 frontend unit, ten Chromium E2E; open → staff reply → inbox notice verified on the running stack.

## Schedule paging and runbook refresh (11 December 2026)

Schedule list and occurrence history are keyset paged (`before`, `limit`) instead of capped at 200/50; the list also filters by `status`, which the dashboard uses to count active plans (shown as "100+" past one page). A cursor from another customer or another schedule is rejected. INCIDENT_RUNBOOKS now starts triage from the operator pages (Background jobs, Reconciliation, Audit filters, metrics) and documents the audited dead-letter requeue. Tests: keyset pages equal one full listing, status filter, bad/foreign cursors 400, occurrence paging across three weekly runs; UI paging and dashboard cap. Local checks: 169 backend, 101 frontend unit, ten Chromium E2E.

## Dashboard trend (16 December 2026)

`GET /analytics/trend` returns spending and income per calendar month (default six, up to twelve) in one grouped SQL statement, using the user's timezone for month boundaries and the same boundary rule as the monthly report. The dashboard shows it as a bar chart; heights are computed from BigInt totals so values past 2^53 stay exact, and each month has screen-reader text. Tests: month labels across a year boundary, trend's current month equals the monthly report, earlier months zero-filled, recipient sees the mirror, `months` bound; UI bar scaling and read-out. Local checks: 171 backend, 103 frontend unit, ten Chromium E2E.

## Accessibility checks (16 December 2026)

`e2e/accessibility.spec.ts` signs in as a customer and as operations and visits 23 pages. On each it reads Chromium's accessibility tree and the DOM and fails on: an interactive control with no accessible name, anything but exactly one level-1 heading, a form field with no label, a duplicated id, an image without alt, or a missing `lang`. It adds no dependency; colour contrast is not covered (that needs axe-core). All pages pass; the checks were confirmed to catch an injected unnamed button, field and link. A redundant `.sr-only` rule was removed (Tailwind provides it). The suite had been one sign-in short of the 10-per-minute login limit (an earlier intermittent schedule E2E failure was this); `LOGIN_ATTEMPTS_PER_MINUTE` now sets the limit, default 10, and only the disposable E2E stack raises it to 100.

## Contract drift check (16 December 2026)

`tests/test_contract_docs.py` reads both contract files (table rows and inline `` `METHOD /path` `` mentions, with `{a,b}` alternatives) and compares paths with the FastAPI routes: anything served but undocumented, or documented but not served, fails. It compares paths only, not methods or payloads. Two rows that used relative `/close` and `/messages` were written out in full. `make test-backend` mounts `docs/` read-only; CI runs on the checkout. Verified by removing a documented route and adding a ghost one.

## Incident evidence (17 December 2026)

INCIDENT_RUNBOOKS grows from ten to sixteen scenarios. New test: notification delivery fails every time → five attempts with 2/4/8/16/32 s backoff → DEAD_LETTER that is never claimed again, with balances, ledger and inbox untouched. The other new rows point at existing tests (audited requeue, stale worker heartbeat, reconciliation of a direct balance edit and of a one-legged transfer, login rate limit). `test_runbook_names_real_tests` fails if any `tests/…::test_…` named in the runbook no longer exists. SLO_AND_METRICS no longer claims the metrics endpoint, heartbeat and reconciliation are missing.

## Bundle budget (17 December 2026)

Secondary pages (accounts detail, recipients, reporting, schedules, inbox, settings, goals, support, operations) load on first visit behind a skeleton; libraries are a separate `vendor` chunk that survives app-only releases in the browser cache. First-visit JavaScript went from 171 kB to 155 kB gzip and the >500 kB chunk warning is gone. `npm run check:bundle` reads the scripts `dist/index.html` loads and fails above 175 kB gzip in total or 500 kB for any chunk; CI runs it after the build. The schedule pager hides when there is only one page. Local checks: 103 frontend unit, 13 Chromium E2E; lazy loading verified in the browser.

## API latency budget (17 December 2026)

`scripts/measure-latency.py` (standard library only) runs after Playwright on the disposable E2E stack: 4 concurrent clients × 25 rounds of five requests including a real transfer, failing if any endpoint's p95 exceeds 500 ms. First run: p95 between 22 and 44 ms; transfers are slowest because every client debits the same account. Results are in SLO_AND_METRICS.

## Vietnamese interface, part 1 (17 December 2026)

Migration 013 constrains `users.locale` to `en`/`vi`; `PATCH /auth/me` accepts `locale`. The frontend has a dependency-free translator (`lib/i18n.ts`): English text is the key into `lib/vi.ts`, so untranslated strings fall back to English; `{name}` placeholders are filled per call. Switching language remounts the routed pages so every string, money and date format follows; the choice is kept in `localStorage` before sign-in and in the profile after, and the profile wins on sign-in. Translated now: app shell and navigation, sign-in page, dashboard (KPIs, six-month chart, balance and account cards, recent activity). Tests: fallback, placeholders, Vietnamese money format, every Vietnamese string uses the same placeholders as its key, toggle saves to the profile only when signed in; backend accepts `vi`, rejects `fr` at the API and in the database. Local checks: 108 frontend unit, 13 E2E.

## Vietnamese interface, part 2 (17 December 2026)

Translated the send-money form (validation messages are translated where they are shown, since schemas are built at import time), transaction history and pagination, receipt, accounts list, about and 404 pages: about 110 strings. New test scans every `t('…')` literal under `src/` and fails if the Vietnamese dictionary lacks it (verified with an injected untranslated string). Local checks: 109 frontend unit, 13 E2E; send, history and receipt checked in Vietnamese in the browser.

## Vietnamese interface, part 3 (17 December 2026)

Translated account opening and detail, saved recipients, transfer templates (including the receipt's "Save as template" box) and savings goals: about 95 strings. Loop variables named `t` were renamed so they no longer shadow the translator. Local checks: 109 frontend unit, 13 E2E; the four pages checked in Vietnamese in the browser.

## Vietnamese interface, part 4 (17 December 2026)

Translated statements, advanced search, monthly insights (budgets, categories, categorisation table) and the inbox page: about 105 strings. The server's "Uncategorized" row (the one with no category id) is labelled on the client. Notification titles and bodies are rendered by the worker in English; translating them needs the worker to read the recipient's locale. Local checks: 109 frontend unit, 13 E2E; the four pages checked in Vietnamese in the browser.

## Vietnamese interface, part 5 (17 December 2026)

Translated scheduled transfers (list, form, review, detail and run history), support (customer pages and the staff queue) and settings: about 125 strings. Labels held in module-level constants (support categories and statuses, notification kinds) stay English in the constant and are translated where they are rendered, because module code runs once, before any language switch. The support form's "About" label became "Topic" so it no longer shares a dictionary entry with the About page. Local checks: 109 frontend unit, 13 E2E; the pages checked in Vietnamese in the browser.

## Vietnamese interface, part 6 (17 December 2026)

Translated the operations console (account controls, background jobs, audit trail, ledger reconciliation), the 403 role screen, the session reconnect screen and the shared error alert: about 95 strings. Every page of the web app now follows the language switch. The error alert passes messages through the dictionary, so client-side messages are translated; messages written by the API stay English unless the dictionary has them. Machine codes (`DELIVERED`, `PROFILE_UPDATED`, `SUCCEEDED`) are left as codes. Local checks: 109 frontend unit, 13 E2E; the four operations pages, the 403 screen and the dashboard checked in Vietnamese in the browser (the operator's profile was switched back to English afterwards).

## Notifications in the recipient's language (17 December 2026)

The worker now writes each notification's title and body in the recipient's `users.locale` at delivery, through `app/i18n.py` (English template as key, falls back to English, amounts grouped as `1.150.000` in Vietnamese). One transfer between Alice (`vi`) and Bob (`en`) gives each a notice in their own language. Delivered text is not rewritten when the language changes later. Tests: `tests/test_notification_locale.py` (delivery in Vietnamese, later notices follow a switch back, placeholder parity, braces in user text, amount format). Local checks: 178 backend, 13 E2E; verified with a real 1,000 VND demo transfer.

## API error messages in Vietnamese (17 December 2026)

The web app's error alert already passed messages through the dictionary; this adds Vietnamese for all 81 messages the API sends, keyed by the server's English text (one code can carry several messages, so the code alone is not enough). `backend/tests/test_error_messages.py` parses every `APIError(...)` in `app/` and fails if a literal message has no entry in `frontend/src/lib/vi.ts` (verified by removing one entry); `make test-backend` mounts `frontend/src/lib` read-only for it, and CI runs from the checkout. The three f-string limit messages (goals, templates, open tickets) are checked by hand. Unknown messages still show in English. Local checks: 179 backend, 110 frontend unit, 13 E2E; an over-balance transfer review shows "Tài khoản nguồn không đủ số dư." in the browser.

## Colour contrast (17 December 2026)

`frontend/e2e/accessibility.spec.ts` now computes WCAG 2.x AA text contrast on all 24 audited pages without axe: text colour against the effective background (translucent layers blended up to the first opaque one), 4.5:1 for normal and 3:1 for large text. Hidden, visually-hidden, `aria-hidden` and disabled text is exempt; text over a gradient or image is skipped and noted as a shortcut. The first run found failures on every page; they came from twelve hard-coded colours (the shared muted text `#687961` among them), each now darkened or lightened within its hue to at least 4.6:1 on the darkest background it sits on, plus a light colour for links on the dark account card and `aria-hidden` on the breadcrumb separator. Local checks: 110 frontend unit, 13 E2E.

## Vietnamese dictionary loaded on demand (17 December 2026)

First-visit JavaScript had grown to 173.6 of the 175 kB gzip budget because `lib/vi.ts` was imported by the translator and shipped to every visitor. It is now a separate 18 kB chunk, fetched only when Vietnamese is chosen: `setLocale` loads it before switching (nothing half-translated; the last of overlapping calls wins), and `main.tsx` waits for it before the first render when the stored choice is Vietnamese, so a returning reader never sees an English flash. First visit is back to 155.8 kB. Checked in the browser: an English reload requests no dictionary chunk; switching to Vietnamese requests it once. Local checks: 111 frontend unit, 13 E2E.

## Simulated incident for development (17 December 2026)

Background jobs has a development-only panel that makes the worker fail every notification delivery for 5 minutes (API: 1–10). The worker checks a `simulated_incidents` row (migration 014) before each outbox delivery and, while it is active, fails the claim through the same retry/backoff/dead-letter path as a real outage with code `SIMULATED_INCIDENT`; the final claim still reaches delivery so it dead-letters. It never touches schedule occurrences, so no money moves. Guard rails: `INCIDENT_SIMULATION` defaults to false and is only set by the local compose file; the API refuses to start with it and `COOKIE_SECURE=true`; when off, the routes return 404 and the panel is hidden; operator-only; start and stop audited; the incident ends by itself. Checked live: two account-status notices dead-lettered within about a minute, then were requeued and delivered after **End incident**. Local checks: 183 backend, 111 frontend unit, 13 E2E.

## Screenshots retaken (17 December 2026)

All twelve images in `docs/screenshots` were regenerated from one `CAPTURE_DEMO=1 CAPTURE_V2=1 make test-e2e` run; they had dated from 12 November. The two dropdown images, previously taken by hand, are now captured by the dropdown E2E. Full-page captures first grow the viewport to the page height, because a `fullPage` shot draws the fixed sidebar only once and leaves it cut off; dropdown captures disable animations so the chevron is not caught mid-turn. Reviewing the new images found two overlaps, both fixed: on screens up to 720 px the breadcrumb ran into the demo badge (the breadcrumb is now hidden there, since the tab strip already marks the section), and on the sign-in page the language toggle touched the demo badge (the badge now leaves room). Local checks: 111 frontend unit, 13 E2E.

## Least-privilege database role (17 December 2026)

Migration 015 creates the `moneta_app` role: SELECT/INSERT/UPDATE/DELETE on every table (and, through default privileges, on tables later migrations add), sequence use, read-only `alembic_version`, and no ownership. `app.roles` runs after migrations with `MIGRATION_DATABASE_URL` (the owner) and creates or updates the login named in `DATABASE_URL` as a member; it does nothing when both URLs name the same user, as in CI. The API and worker now connect as `banking_app`; migrations, `make test-backend` and the restore check use the owner. `tests/test_app_role.py` shows the role can read and write rows but cannot disable or drop triggers, truncate the audit log, change the schema version or create tables, and that the login is created once and kept in sync.

## Shared rate limits (17 December 2026)

Sign-in (10 a minute per address), password change (5 per user) and recipient lookup (30 per user) were counted in each process's memory, so more API processes or a restart multiplied or reset them. Migration 016 adds `rate_limit_hits`; `security.take()` records a hit in its own transaction under a per-key advisory lock, deletes hits older than a minute and refuses once the limit is reached. Tests: hits written by another process count and expired ones do not; 20 concurrent attempts against a limit of 4 let exactly 4 through, and fail without the lock (checked by removing it). Found on the way: nginx does not forward the client address, so behind it all web users share one sign-in bucket.

## Client address behind nginx (17 December 2026)

nginx proxied `/api/` without the client address, so the backend saw nginx's address for every browser request and all web users shared one sign-in bucket. nginx now overwrites `X-Forwarded-For` (and sets `X-Forwarded-Proto`), and the backend's uvicorn trusts those headers only from private addresses (`FORWARDED_ALLOW_IPS`). Checked live: a failed sign-in from the host through nginx is counted under the host's Docker gateway address, not nginx's; a spoofed `X-Forwarded-For` sent to nginx is ignored; a second client on the Docker network gets its own bucket. Limit: the private ranges include Docker's gateway, so a caller on this machine using the loopback-only port 8000 can still choose an address. E2E: 13 passed.

## Runtime-only backend image (17 December 2026)

The API and worker image installed the `dev` extras (pytest, ruff, coverage) and copied the test suite. `backend/Dockerfile` now has a `runtime` stage (dependencies, `app`, `alembic.ini`, migrations, no pip build leftovers) that the services run, and a `dev` stage on top of it with the test tools and tests. The compose service `backend-dev` (profile `tools`, never started by `up`) builds that stage for `make test-backend` and `make lint`. Image size 381 MB to 311 MB. Checked: pytest and ruff absent in the running API and worker; lint, 194 backend tests (97%), 36 parity cases, 13 E2E and the backup/restore check pass.

## Threat-driven load test (17 December 2026)

`scripts/abuse-load.py` (standard library, reuses `measure-latency.py`) runs three threat-model scenarios at the end of every `make test-e2e`: a read flood by one customer while another works (no 5xx, honest p95 < 500 ms), 20 concurrent replays of one transfer (one transfer, money moved once) and 150 concurrent wrong passwords (only 401/429, never more checks than the limit). First run: all pass; the read flood was fully served (596 × 200) and the honest p95 stayed under 100 ms. Results and the remaining gap (no quota on authenticated reads) are in SLO_AND_METRICS.

## Next action

Every row in the feature matrix is EXISTS and the listed hardening is done. Open gaps: no quota on authenticated reads, schedule creation or inbox polling; capacity on real hardware is unmeasured.
