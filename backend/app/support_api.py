"""Customer support tickets. Staff never see message authors' accounts beyond the ticket owner."""

import uuid
from datetime import UTC, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.accounts import audit, notify
from app.db import get_db
from app.errors import APIError
from app.models import Account, SupportMessage, SupportTicket, Transfer, User
from app.schemas import (
    StaffTicketOutput,
    SupportMessageInput,
    TicketDetail,
    TicketInput,
    TicketOutput,
)
from app.security import require_roles

router = APIRouter(prefix="/api/v1", tags=["support"])
DB = Annotated[Session, Depends(get_db)]
Customer = Annotated[User, Depends(require_roles("CUSTOMER"))]
Operator = Annotated[User, Depends(require_roles("OPERATIONS"))]
MAX_OPEN_TICKETS = 5


def locked_ticket(db, ticket_id, owner_id=None, lock=True):
    query = select(SupportTicket).where(SupportTicket.id == ticket_id)
    if owner_id is not None:
        query = query.where(SupportTicket.user_id == owner_id)
    row = db.scalar(query.with_for_update() if lock else query)
    if row is None:
        raise APIError(404, "TICKET_NOT_FOUND", "Support request not found.")
    return row


def detail(db, ticket):
    messages = db.scalars(
        select(SupportMessage)
        .where(SupportMessage.ticket_id == ticket.id)
        .order_by(SupportMessage.created_at, SupportMessage.id)
    )
    return {**TicketOutput.model_validate(ticket).model_dump(), "messages": list(messages)}


def add_message(db, ticket, author, body, request_id):
    if ticket.status == "CLOSED":
        raise APIError(409, "TICKET_CLOSED", "This request is closed. Open a new one instead.")
    staff = author.role != "CUSTOMER"
    db.add(
        SupportMessage(ticket_id=ticket.id, author_user_id=author.id, from_staff=staff, body=body)
    )
    ticket.status = "ANSWERED" if staff else "OPEN"
    ticket.updated_at = datetime.now(UTC)
    event = audit(
        db,
        author.id,
        "SUPPORT_REPLIED" if staff else "SUPPORT_MESSAGE",
        "support_ticket",
        ticket.id,
        request_id,
    )
    if staff:
        notify(db, db.get(User, ticket.user_id), "SUPPORT", event, request_id)


# Customer side ----------------------------------------------------------------


@router.get("/support/tickets", response_model=list[TicketOutput])
def my_tickets(user: Customer, db: DB):
    return list(
        db.scalars(
            select(SupportTicket)
            .where(SupportTicket.user_id == user.id)
            .order_by(SupportTicket.updated_at.desc(), SupportTicket.id.desc())
            .limit(100)
        )
    )


@router.post("/support/tickets", response_model=TicketDetail, status_code=201)
def open_ticket(payload: TicketInput, user: Customer, db: DB, request: Request):
    with db.begin():
        db.get(User, user.id, with_for_update=True)  # serialises the open-ticket count
        if payload.transfer_id is not None:
            # Only a transfer the customer sent or received can be attached.
            owned = select(Account.id).where(Account.user_id == user.id)
            linked = db.scalar(
                select(Transfer.id).where(
                    Transfer.id == payload.transfer_id,
                    or_(
                        Transfer.source_account_id.in_(owned),
                        Transfer.destination_account_id.in_(owned),
                    ),
                )
            )
            if linked is None:
                raise APIError(404, "TRANSFER_NOT_FOUND", "Transfer not found.")
        open_count = db.scalar(
            select(func.count())
            .select_from(SupportTicket)
            .where(SupportTicket.user_id == user.id, SupportTicket.status != "CLOSED")
        )
        if open_count >= MAX_OPEN_TICKETS:
            raise APIError(
                409,
                "TOO_MANY_OPEN_TICKETS",
                f"You can have up to {MAX_OPEN_TICKETS} open requests. Close one first.",
            )
        ticket = SupportTicket(
            user_id=user.id,
            subject=payload.subject,
            category=payload.category,
            transfer_id=payload.transfer_id,
        )
        db.add(ticket)
        db.flush()
        db.add(
            SupportMessage(
                ticket_id=ticket.id, author_user_id=user.id, from_staff=False, body=payload.body
            )
        )
        audit(db, user.id, "SUPPORT_OPENED", "support_ticket", ticket.id, request.state.request_id)
        db.flush()
        db.refresh(ticket)
        return detail(db, ticket)


@router.get("/support/tickets/{ticket_id}", response_model=TicketDetail)
def my_ticket(ticket_id: uuid.UUID, user: Customer, db: DB):
    return detail(db, locked_ticket(db, ticket_id, user.id, lock=False))


@router.post("/support/tickets/{ticket_id}/messages", response_model=TicketDetail)
def customer_reply(
    ticket_id: uuid.UUID, payload: SupportMessageInput, user: Customer, db: DB, request: Request
):
    with db.begin():
        ticket = locked_ticket(db, ticket_id, user.id)
        add_message(db, ticket, user, payload.body, request.state.request_id)
        db.flush()
        return detail(db, ticket)


@router.post("/support/tickets/{ticket_id}/close", response_model=TicketOutput)
def customer_close(ticket_id: uuid.UUID, user: Customer, db: DB, request: Request):
    with db.begin():
        ticket = locked_ticket(db, ticket_id, user.id)
        close(db, ticket, user, request.state.request_id)
    return ticket


def close(db, ticket, actor, request_id):
    if ticket.status != "CLOSED":  # idempotent
        ticket.status = "CLOSED"
        ticket.updated_at = datetime.now(UTC)
        audit(db, actor.id, "SUPPORT_CLOSED", "support_ticket", ticket.id, request_id)


# Operations side ----------------------------------------------------------------


@router.get("/ops/support/tickets", response_model=list[StaffTicketOutput])
def queue(
    user: Operator,
    db: DB,
    status: Literal["OPEN", "ANSWERED", "CLOSED"] | None = Query(None),
):
    query = select(SupportTicket, User.display_name).join(User, User.id == SupportTicket.user_id)
    if status:
        query = query.where(SupportTicket.status == status)
    # Oldest waiting first, so nobody is starved by newer requests.
    rows = db.execute(query.order_by(SupportTicket.updated_at, SupportTicket.id).limit(100)).all()
    return [
        {**TicketOutput.model_validate(ticket).model_dump(), "customer_name": name}
        for ticket, name in rows
    ]


@router.get("/ops/support/tickets/{ticket_id}", response_model=TicketDetail)
def staff_ticket(ticket_id: uuid.UUID, user: Operator, db: DB):
    return detail(db, locked_ticket(db, ticket_id, lock=False))


@router.post("/ops/support/tickets/{ticket_id}/messages", response_model=TicketDetail)
def staff_reply(
    ticket_id: uuid.UUID, payload: SupportMessageInput, user: Operator, db: DB, request: Request
):
    with db.begin():
        ticket = locked_ticket(db, ticket_id)
        add_message(db, ticket, user, payload.body, request.state.request_id)
        db.flush()
        return detail(db, ticket)


@router.post("/ops/support/tickets/{ticket_id}/close", response_model=TicketOutput)
def staff_close(ticket_id: uuid.UUID, user: Operator, db: DB, request: Request):
    with db.begin():
        ticket = locked_ticket(db, ticket_id)
        close(db, ticket, user, request.state.request_id)
    return ticket
