"""One lightweight DB worker; run more instances without changing money semantics."""

import json
import logging
import os
import random
import signal
import socket
import threading
import time
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import and_, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import DBAPIError

from app.accounts import audit
from app.db import SessionLocal
from app.errors import APIError
from app.i18n import amount, tr
from app.models import (
    Account,
    AuditEvent,
    Budget,
    BudgetAlert,
    Category,
    Notification,
    OutboxEvent,
    ScheduleOccurrence,
    SimulatedIncident,
    SupportTicket,
    TransferSchedule,
    User,
    WorkerHeartbeat,
)
from app.scheduling import add_occurrence, next_instant
from app.schemas import TransferInput
from app.transfers import execute_transfer

logger = logging.getLogger("banking.worker")
LEASE_SECONDS = 60
MAX_ATTEMPTS = 5
HEARTBEAT_SECONDS = 5


def claim(model, now):
    ready_states = (
        ["SCHEDULED", "FAILED_RETRYABLE"]
        if model is ScheduleOccurrence
        else ["PENDING", "RETRYABLE"]
    )
    with SessionLocal.begin() as db:
        query = select(model).where(
            or_(
                and_(model.state.in_(ready_states), model.available_at <= now),
                and_(model.state == "CLAIMED", model.lease_until <= now),
            )
        )
        if model is ScheduleOccurrence:
            query = query.join(TransferSchedule).where(TransferSchedule.status == "ACTIVE")
        row = db.scalar(
            query.order_by(model.available_at, model.id)
            .limit(1)
            .with_for_update(skip_locked=True, of=model)
        )
        if row is None:
            return None
        if row.attempt_count >= MAX_ATTEMPTS:
            row.last_error_code = "RETRY_EXHAUSTED"
        else:
            row.attempt_count += 1
        row.state, row.lease_token = "CLAIMED", uuid.uuid4()
        row.lease_until = now + timedelta(seconds=LEASE_SECONDS)
        return row.id, row.lease_token


def clear_lease(row):
    row.lease_until = row.lease_token = None


def execute_occurrence(row_id, token, now):
    with SessionLocal.begin() as db:
        schedule_id = db.scalar(
            select(ScheduleOccurrence.schedule_id).where(ScheduleOccurrence.id == row_id)
        )
        if schedule_id is None:
            return
        # Lifecycle actions take the same schedule lock before the occurrence lock.
        schedule = db.scalar(
            select(TransferSchedule).where(TransferSchedule.id == schedule_id).with_for_update()
        )
        row = db.scalar(
            select(ScheduleOccurrence).where(ScheduleOccurrence.id == row_id).with_for_update()
        )
        if row.state != "CLAIMED" or row.lease_token != token:
            return  # Fenced stale worker; a newer lease owns execution.
        if schedule.status != "ACTIVE":
            row.state = "SCHEDULED" if schedule.status == "PAUSED" else "CANCELLED"
            clear_lease(row)
            return
        if row.last_error_code == "RETRY_EXHAUSTED":
            status, body = 503, {"error": {"code": "RETRY_EXHAUSTED"}}
        else:
            payload = TransferInput.model_validate(
                {
                    name: getattr(schedule, name)
                    for name in (
                        "source_account_id",
                        "destination_account_id",
                        "amount_vnd",
                        "memo",
                    )
                }
            )
            try:
                status, body, _ = execute_transfer(
                    db,
                    schedule.user_id,
                    payload,
                    f"schedule:{row.id}",
                    row.request_id,
                    own_transaction=False,
                )
            except APIError as error:
                status, body = error.status, {"error": {"code": error.code}}
        if status == 201:
            row.state, row.transfer_id, row.last_error_code = (
                "SUCCEEDED",
                uuid.UUID(body["id"]),
                None,
            )
        else:
            row.state, row.last_error_code = "FAILED_PERMANENT", body["error"]["code"]
        clear_lease(row)
        schedule.runs_completed += 1
        schedule.version += 1
        due = None if schedule.runs_completed >= schedule.max_runs else next_instant(schedule, now)
        add_occurrence(db, schedule, due)
        audit(
            db,
            schedule.user_id,
            "SCHEDULE_EXECUTED",
            "schedule",
            schedule.id,
            row.request_id,
            occurrence_id=str(row.id),
            state=row.state,
            error_code=row.last_error_code,
        )
        db.add(
            OutboxEvent(
                user_id=schedule.user_id,
                kind="SCHEDULE_OUTCOME",
                entity_id=row.id,
                request_id=row.request_id,
            )
        )
        # Money, saved idempotency, occurrence ack and event commit together.


FREEZE_REASONS = {
    "CUSTOMER_REQUEST": "at your request",
    "RISK_REVIEW": "for a risk review",
    "TEST_INCIDENT": "for a controlled test",
}


def describe_audit(db, event, locale="en"):
    meta = event.safe_metadata
    if event.action in ("ACCOUNT_FROZEN", "ACCOUNT_UNFROZEN"):
        number = db.scalar(select(Account.account_number).where(Account.id == event.target_id))
        if event.action == "ACCOUNT_UNFROZEN":
            return tr(locale, "Account unfrozen"), tr(
                locale, "Outgoing transfers from {number} are available again.", number=number
            )
        why = tr(locale, FREEZE_REASONS.get(meta.get("reason"), "by operations"))
        return tr(locale, "Account frozen"), tr(
            locale,
            "Outgoing transfers from {number} are paused {why}. Incoming money still arrives.",
            number=number,
            why=why,
        )
    if event.action == "SUPPORT_REPLIED":
        subject = db.scalar(
            select(SupportTicket.subject).where(SupportTicket.id == event.target_id)
        )
        return tr(locale, "Support replied"), tr(
            locale, "Re: {subject}. Open Support to read the answer.", subject=subject
        )[:300]
    if event.action == "PASSWORD_CHANGED":
        return tr(locale, "Password changed"), tr(
            locale,
            "Your password was changed and {count} other device(s) were signed out. "
            "If this was not you, contact the bank.",
            count=meta.get("revoked_sessions", 0),
        )
    count = meta.get("revoked_sessions", 1)  # SESSION_REVOKED signs out exactly one
    return tr(locale, "Device signed out"), tr(
        locale, "{count} device(s) were signed out of your account from Settings.", count=count
    )


def deliver_event(row_id, token, now):
    with SessionLocal.begin() as db:
        row = db.scalar(select(OutboxEvent).where(OutboxEvent.id == row_id).with_for_update())
        if row is None or row.state != "CLAIMED" or row.lease_token != token:
            return
        owner = db.get(User, row.user_id)
        # Text is fixed at delivery in the recipient's language at that moment.
        locale = owner.locale
        if row.last_error_code == "RETRY_EXHAUSTED":
            row.state = "DEAD_LETTER"
        elif row.kind in owner.muted_notification_kinds:
            # Opt-out is honoured at delivery time; the event row keeps the decision.
            row.state, row.last_error_code = "SUPPRESSED", None
        else:
            title, body = (
                tr(locale, "Transfer posted"),
                tr(
                    locale,
                    "An internal demo transfer was committed. View its receipt for details.",
                ),
            )
            if row.kind == "SCHEDULE_OUTCOME":
                occurrence = db.get(ScheduleOccurrence, row.entity_id)
                title = tr(
                    locale,
                    "Scheduled transfer succeeded"
                    if occurrence.state == "SUCCEEDED"
                    else "Scheduled transfer failed",
                )
                body = tr(
                    locale,
                    "View schedule execution history for the committed outcome or rejection reason.",
                )
            if row.kind in ("ACCOUNT_STATUS", "SECURITY", "SUPPORT"):
                title, body = describe_audit(db, db.get(AuditEvent, row.entity_id), locale)
            if row.kind == "BUDGET_THRESHOLD":
                alert = db.get(BudgetAlert, row.entity_id)
                if alert is None:  # budget or category was deleted before delivery
                    title, body = (
                        tr(locale, "Budget alert"),
                        tr(locale, "A budget you have since removed reached a threshold."),
                    )
                else:
                    name = db.scalar(
                        select(Category.name)
                        .join(Budget, Budget.category_id == Category.id)
                        .where(Budget.id == alert.budget_id)
                    )
                    title = tr(
                        locale, "Budget exceeded" if alert.threshold == 100 else "Budget 80% used"
                    )
                    body = tr(
                        locale,
                        "{name} spending for {month} reached {spent} of {limit} VND.",
                        name=name,
                        month=alert.month,
                        spent=amount(alert.spent_vnd, locale),
                        limit=amount(alert.limit_vnd, locale),
                    )[:300]
            db.execute(
                insert(Notification)
                .values(
                    id=uuid.uuid4(),
                    user_id=row.user_id,
                    event_id=row.id,
                    kind=row.kind,
                    entity_id=row.entity_id,
                    title=title,
                    body=body,
                )
                .on_conflict_do_nothing(index_elements=["event_id"])
            )
            row.state, row.last_error_code = "DELIVERED", None
        clear_lease(row)


def fail_claim(model, row_id, token, now, code="TEMPORARY_DATABASE_ERROR"):
    # No exception text: SQL/parameters may contain sensitive application data.
    with SessionLocal.begin() as db:
        row = db.scalar(select(model).where(model.id == row_id).with_for_update())
        if row is None or row.state != "CLAIMED" or row.lease_token != token:
            return
        clear_lease(row)
        row.last_error_code = code
        row.state = "FAILED_RETRYABLE" if model is ScheduleOccurrence else "RETRYABLE"
        row.available_at = now + timedelta(
            seconds=min(300, 2**row.attempt_count) + random.uniform(0, 1)
        )
        if row.attempt_count >= MAX_ATTEMPTS:
            # A final fenced claim records terminal schedule outcome or outbox dead letter.
            row.last_error_code = "RETRY_EXHAUSTED"
    logger.warning(json.dumps({"job_id": str(row_id), "state": "RETRYABLE"}))


def delivery_incident(row_id, now):
    with SessionLocal() as db:
        incident = db.get(SimulatedIncident, "NOTIFICATION_DELIVERY")
        if incident is None or incident.active_until <= now:
            return False
        # The claim after the last retry must reach deliver_event, which dead-letters it.
        code = db.scalar(select(OutboxEvent.last_error_code).where(OutboxEvent.id == row_id))
        return code != "RETRY_EXHAUSTED"


def tick(now=None):
    now = now or datetime.now(UTC)
    worked = False
    for model, handler in ((ScheduleOccurrence, execute_occurrence), (OutboxEvent, deliver_event)):
        lease = claim(model, now)
        if lease is None:
            continue
        worked = True
        if model is OutboxEvent and delivery_incident(lease[0], now):
            # Same retry, backoff and dead-letter path as a real outage; no message is written.
            fail_claim(model, *lease, now, "SIMULATED_INCIDENT")
            continue
        try:
            handler(*lease, now)
            logger.info(
                json.dumps({"job_id": str(lease[0]), "stage": model.__tablename__, "handled": True})
            )
        except DBAPIError:
            fail_claim(model, *lease, now)
    return worked


def beat(worker_id, started_at, jobs_handled, now=None):
    now = now or datetime.now(UTC)
    with SessionLocal.begin() as db:
        db.execute(
            insert(WorkerHeartbeat)
            .values(
                worker_id=worker_id,
                started_at=started_at,
                last_seen_at=now,
                jobs_handled=jobs_handled,
            )
            .on_conflict_do_update(
                index_elements=["worker_id"],
                set_={"last_seen_at": now, "jobs_handled": jobs_handled},
            )
        )


def main():
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    stopped = threading.Event()
    for name in (signal.SIGTERM, signal.SIGINT):
        signal.signal(name, lambda *_: stopped.set())
    worker_id = f"{socket.gethostname()}:{os.getpid()}"[:100]
    started_at = datetime.now(UTC)
    handled, last_beat = 0, 0.0
    while not stopped.is_set():
        try:
            worked = tick()
            handled += worked
            if time.monotonic() - last_beat >= HEARTBEAT_SECONDS:
                beat(worker_id, started_at, handled)
                last_beat = time.monotonic()
        except DBAPIError:
            logger.error(json.dumps({"error_code": "WORKER_DATABASE_UNAVAILABLE"}))
            worked = False
        stopped.wait(0.1 if worked else 1)


if __name__ == "__main__":
    main()
