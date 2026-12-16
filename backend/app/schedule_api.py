"""Owner-scoped scheduling routes; posting remains in the transfer service."""

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, Query, Request
from sqlalchemy import select, tuple_
from sqlalchemy.orm import Session

from app import scheduling
from app.db import get_db
from app.errors import APIError
from app.models import ScheduleOccurrence, TransferSchedule, User
from app.schemas import ScheduleAction, ScheduleDetail, ScheduleEdit, ScheduleInput, ScheduleOutput
from app.security import require_roles

router = APIRouter(prefix="/api/v1/scheduled-transfers", tags=["schedules"])
DB = Annotated[Session, Depends(get_db)]
Customer = Annotated[User, Depends(require_roles("CUSTOMER"))]


def older_than(column_at, column_id, anchor_at, anchor_id):
    return tuple_(column_at, column_id) < tuple_(anchor_at, anchor_id)


@router.get("", response_model=list[ScheduleOutput])
def list_schedules(
    user: Customer,
    db: DB,
    limit: int = Query(50, ge=1, le=100),
    before: uuid.UUID | None = None,
    status: Literal["ACTIVE", "PAUSED", "CANCELLED", "COMPLETED"] | None = None,
):
    query = select(TransferSchedule).where(TransferSchedule.user_id == user.id)
    if status:
        query = query.where(TransferSchedule.status == status)
    if before:
        anchor = db.scalar(query.where(TransferSchedule.id == before))
        if anchor is None:
            raise APIError(400, "INVALID_CURSOR", "Schedule cursor does not identify a schedule.")
        query = query.where(
            older_than(
                TransferSchedule.created_at, TransferSchedule.id, anchor.created_at, anchor.id
            )
        )
    order = (TransferSchedule.created_at.desc(), TransferSchedule.id.desc())
    return list(db.scalars(query.order_by(*order).limit(limit)))


@router.post("", status_code=201, response_model=ScheduleOutput)
def create_schedule(
    payload: ScheduleInput,
    user: Customer,
    db: DB,
    request: Request,
    key: Annotated[
        str,
        Header(alias="Idempotency-Key", min_length=8, max_length=100, pattern=r"^[A-Za-z0-9_-]+$"),
    ],
):
    return scheduling.create_schedule(db, user, payload, request.state.request_id, key)


@router.get("/{schedule_id}", response_model=ScheduleDetail)
def schedule_detail(
    schedule_id: uuid.UUID,
    user: Customer,
    db: DB,
    limit: int = Query(50, ge=1, le=100),
    before: uuid.UUID | None = None,
):
    row = scheduling.owned_schedule(db, user.id, schedule_id)
    query = select(ScheduleOccurrence).where(ScheduleOccurrence.schedule_id == row.id)
    if before:
        anchor = db.scalar(query.where(ScheduleOccurrence.id == before))
        if anchor is None:
            raise APIError(
                400, "INVALID_CURSOR", "Occurrence cursor does not belong to this schedule."
            )
        query = query.where(
            older_than(ScheduleOccurrence.due_at, ScheduleOccurrence.id, anchor.due_at, anchor.id)
        )
    order = (ScheduleOccurrence.due_at.desc(), ScheduleOccurrence.id.desc())
    occurrences = list(db.scalars(query.order_by(*order).limit(limit)))
    return {"schedule": row, "occurrences": occurrences}


@router.patch("/{schedule_id}", response_model=ScheduleOutput)
def edit_schedule(
    schedule_id: uuid.UUID, payload: ScheduleEdit, user: Customer, db: DB, request: Request
):
    return scheduling.change_schedule(
        db, user, schedule_id, payload, "edit", request.state.request_id
    )


@router.post("/{schedule_id}/{action}", response_model=ScheduleOutput)
def schedule_action(
    schedule_id: uuid.UUID,
    action: Literal["pause", "resume", "cancel"],
    payload: ScheduleAction,
    user: Customer,
    db: DB,
    request: Request,
):
    return scheduling.change_schedule(
        db, user, schedule_id, payload, action, request.state.request_id
    )
