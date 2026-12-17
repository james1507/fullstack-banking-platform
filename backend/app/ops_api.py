"""Operations view of background work: queue depth, failures, worker liveness, metrics."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import case, func, select, text
from sqlalchemy.orm import Session

from app.accounts import audit
from app.config import settings
from app.db import get_db
from app.errors import APIError
from app.models import (
    Account,
    LedgerEntry,
    OutboxEvent,
    ScheduleOccurrence,
    SimulatedIncident,
    Transfer,
    User,
    WorkerHeartbeat,
)
from app.schemas import IncidentInput, RequeueInput
from app.security import require_roles

router = APIRouter(prefix="/api/v1/ops", tags=["operations"])
DB = Annotated[Session, Depends(get_db)]
Operator = Annotated[User, Depends(require_roles("OPERATIONS"))]
Reviewer = Annotated[User, Depends(require_roles("OPERATIONS", "AUDITOR"))]
STALE_AFTER = timedelta(seconds=30)
INCIDENT = "NOTIFICATION_DELIVERY"
# Audit rows need a target id; the incident kind has a fixed one.
INCIDENT_ID = uuid.uuid5(uuid.NAMESPACE_URL, "moneta:simulated_incident:" + INCIDENT)
LIST_LIMIT = 50


def snapshot(db, now):
    outbox = dict(
        db.execute(select(OutboxEvent.state, func.count()).group_by(OutboxEvent.state)).all()
    )
    occurrences = dict(
        db.execute(
            select(ScheduleOccurrence.state, func.count()).group_by(ScheduleOccurrence.state)
        ).all()
    )
    oldest = db.scalar(
        select(func.min(OutboxEvent.created_at)).where(
            OutboxEvent.state.in_(["PENDING", "RETRYABLE"])
        )
    )
    workers = [
        {
            "worker_id": row.worker_id,
            "started_at": row.started_at,
            "last_seen_at": row.last_seen_at,
            "jobs_handled": row.jobs_handled,
            "stale": now - row.last_seen_at > STALE_AFTER,
        }
        for row in db.scalars(
            select(WorkerHeartbeat)
            # Restarted containers get new IDs; long-gone workers are history, not alerts.
            .where(WorkerHeartbeat.last_seen_at > now - timedelta(days=1))
            .order_by(WorkerHeartbeat.last_seen_at.desc())
            .limit(20)
        )
    ]
    return {
        "generated_at": now,
        "outbox": outbox,
        "occurrences": occurrences,
        "oldest_pending_outbox_seconds": int((now - oldest).total_seconds()) if oldest else None,
        "workers": workers,
    }


@router.get("/queues")
def queues(user: Operator, db: DB):
    now = datetime.now(UTC)
    # No owner IDs or message bodies: operators need the job, not the customer.
    dead = db.execute(
        select(
            OutboxEvent.id,
            OutboxEvent.kind,
            OutboxEvent.attempt_count,
            OutboxEvent.last_error_code,
            OutboxEvent.created_at,
        )
        .where(OutboxEvent.state == "DEAD_LETTER")
        .order_by(OutboxEvent.created_at.desc())
        .limit(LIST_LIMIT)
    )
    failed = db.execute(
        select(
            ScheduleOccurrence.id,
            ScheduleOccurrence.schedule_id,
            ScheduleOccurrence.due_at,
            ScheduleOccurrence.attempt_count,
            ScheduleOccurrence.last_error_code,
        )
        .where(ScheduleOccurrence.state == "FAILED_PERMANENT")
        .order_by(ScheduleOccurrence.due_at.desc())
        .limit(LIST_LIMIT)
    )
    incident = db.get(SimulatedIncident, INCIDENT)
    return {
        **snapshot(db, now),
        # None when the deployment does not allow simulation; the page hides the controls.
        "incident": (
            {
                "active_until": incident.active_until
                if incident and incident.active_until > now
                else None
            }
            if settings().incident_simulation
            else None
        ),
        "dead_letters": [dict(row._mapping) for row in dead],
        "failed_occurrences": [dict(row._mapping) for row in failed],
    }


@router.post("/outbox/{event_id}/requeue")
def requeue(event_id: uuid.UUID, payload: RequeueInput, user: Operator, db: DB, request: Request):
    # Delivery is idempotent per event (unique notification.event_id), so a retry cannot duplicate.
    with db.begin():
        row = db.scalar(select(OutboxEvent).where(OutboxEvent.id == event_id).with_for_update())
        if row is None:
            raise APIError(404, "EVENT_NOT_FOUND", "Outbox event not found.")
        if row.state != "DEAD_LETTER":
            raise APIError(
                409, "EVENT_NOT_DEAD_LETTER", "Only dead-lettered events can be requeued."
            )
        row.state, row.attempt_count, row.last_error_code = "PENDING", 0, None
        row.available_at = datetime.now(UTC)
        audit(
            db,
            user.id,
            "OUTBOX_REQUEUED",
            "outbox_event",
            row.id,
            request.state.request_id,
            reason=payload.reason,
            kind=row.kind,
        )
    return {"id": event_id, "state": "PENDING"}


def incident_allowed():
    if not settings().incident_simulation:
        # Same answer as a route that does not exist.
        raise HTTPException(404, "Not Found")


@router.put("/incidents/notification-delivery")
def start_incident(payload: IncidentInput, user: Operator, db: DB, request: Request):
    incident_allowed()
    until = datetime.now(UTC) + timedelta(minutes=payload.minutes)
    with db.begin():
        incident = db.get(SimulatedIncident, INCIDENT, with_for_update=True)
        if incident is None:
            incident = SimulatedIncident(kind=INCIDENT, started_by=user.id)
            db.add(incident)
        incident.started_by, incident.started_at, incident.active_until = (
            user.id,
            datetime.now(UTC),
            until,
        )
        audit(
            db,
            user.id,
            "INCIDENT_STARTED",
            "simulated_incident",
            INCIDENT_ID,
            request.state.request_id,
            kind=INCIDENT,
            minutes=payload.minutes,
        )
    return {"active_until": until}


@router.delete("/incidents/notification-delivery")
def stop_incident(user: Operator, db: DB, request: Request):
    incident_allowed()
    with db.begin():
        incident = db.get(SimulatedIncident, INCIDENT, with_for_update=True)
        if incident is not None:
            db.delete(incident)
            audit(
                db,
                user.id,
                "INCIDENT_STOPPED",
                "simulated_incident",
                INCIDENT_ID,
                request.state.request_id,
                kind=INCIDENT,
            )
    return {"active_until": None}


@router.get("/metrics", response_class=Response, responses={200: {"content": {"text/plain": {}}}})
def metrics(user: Operator, db: DB):
    now = datetime.now(UTC)
    data = snapshot(db, now)
    lines = [
        "# HELP moneta_outbox_events Outbox events by state.",
        "# TYPE moneta_outbox_events gauge",
        *(f'moneta_outbox_events{{state="{k}"}} {v}' for k, v in sorted(data["outbox"].items())),
        "# HELP moneta_schedule_occurrences Schedule occurrences by state.",
        "# TYPE moneta_schedule_occurrences gauge",
        *(
            f'moneta_schedule_occurrences{{state="{k}"}} {v}'
            for k, v in sorted(data["occurrences"].items())
        ),
        "# HELP moneta_outbox_oldest_pending_seconds Age of the oldest undelivered event.",
        "# TYPE moneta_outbox_oldest_pending_seconds gauge",
        f"moneta_outbox_oldest_pending_seconds {data['oldest_pending_outbox_seconds'] or 0}",
        "# HELP moneta_worker_heartbeat_age_seconds Seconds since each worker last reported.",
        "# TYPE moneta_worker_heartbeat_age_seconds gauge",
        *(
            f'moneta_worker_heartbeat_age_seconds{{worker="{w["worker_id"]}"}} '
            f"{int((now - w['last_seen_at']).total_seconds())}"
            for w in data["workers"]
        ),
    ]
    return Response("\n".join(lines) + "\n", media_type="text/plain; version=0.0.4")


@router.get("/reconciliation")
def reconciliation(user: Reviewer, db: DB, request: Request):
    """Read-only ledger check: balance = opening baseline + credits - debits, per account."""
    with db.begin():
        # One snapshot so balances and ledger sums come from the same committed state.
        db.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ"))
        signed = case(
            (LedgerEntry.direction == "CREDIT", LedgerEntry.amount_vnd),
            else_=-LedgerEntry.amount_vnd,
        )
        movements = (
            select(LedgerEntry.account_id, func.sum(signed).label("net"))
            .group_by(LedgerEntry.account_id)
            .subquery()
        )
        accounts = db.execute(
            select(
                Account.id,
                Account.account_number,
                Account.balance_vnd,
                Account.opening_balance_vnd,
                func.coalesce(movements.c.net, 0),
            ).outerjoin(movements, movements.c.account_id == Account.id)
        ).all()
        good = lambda direction, column: func.sum(  # noqa: E731
            case(
                (
                    (LedgerEntry.direction == direction)
                    & (LedgerEntry.account_id == column)
                    & (LedgerEntry.amount_vnd == Transfer.amount_vnd),
                    1,
                ),
                else_=0,
            )
        )
        entries = func.count(LedgerEntry.id)
        debits = good("DEBIT", Transfer.source_account_id)
        credits = good("CREDIT", Transfer.destination_account_id)
        broken = db.execute(
            select(Transfer.id, Transfer.reference, entries)
            .outerjoin(LedgerEntry, LedgerEntry.transfer_id == Transfer.id)
            .group_by(Transfer.id)
            .having((entries != 2) | (debits != 1) | (credits != 1))
            .order_by(Transfer.created_at)
            .limit(LIST_LIMIT)
        ).all()
        transfer_count = db.scalar(select(func.count()).select_from(Transfer))
        mismatches = [
            {
                "account_id": account_id,
                "account_number": number,
                "balance_vnd": str(balance),
                "expected_vnd": str(opening + int(net)),
                "difference_vnd": str(balance - opening - int(net)),
            }
            for account_id, number, balance, opening, net in accounts
            if balance != opening + int(net)
        ]
        total_balance = sum(row[2] for row in accounts)
        total_opening = sum(row[3] for row in accounts)
        result = {
            "checked_at": datetime.now(UTC),
            "account_count": len(accounts),
            "transfer_count": transfer_count,
            "money_encoding": "decimal-string-vnd",
            "total_balance_vnd": str(total_balance),
            "total_opening_vnd": str(total_opening),
            # Every transfer is internal, so money is only ever moved, never created.
            "conserved": total_balance == total_opening,
            "mismatches": mismatches[:LIST_LIMIT],
            "mismatch_count": len(mismatches),
            "unbalanced_transfers": [
                {"transfer_id": tid, "reference": ref, "entry_count": count}
                for tid, ref, count in broken
            ],
        }
        result["ok"] = result["conserved"] and not mismatches and not broken
        audit(
            db,
            user.id,
            "RECONCILIATION_RUN",
            "system",
            user.id,
            request.state.request_id,
            ok=result["ok"],
            mismatches=len(mismatches),
            unbalanced=len(broken),
        )
    return result
