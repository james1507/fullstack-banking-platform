"""Operations view of background work: queue depth, failures, worker liveness, metrics."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.accounts import audit
from app.db import get_db
from app.errors import APIError
from app.models import OutboxEvent, ScheduleOccurrence, User, WorkerHeartbeat
from app.schemas import RequeueInput
from app.security import require_roles

router = APIRouter(prefix="/api/v1/ops", tags=["operations"])
DB = Annotated[Session, Depends(get_db)]
Operator = Annotated[User, Depends(require_roles("OPERATIONS"))]
STALE_AFTER = timedelta(seconds=30)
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
    return {
        **snapshot(db, now),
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
