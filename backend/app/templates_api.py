"""Saved transfer templates. Using one only prefills the normal review-and-confirm flow."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.accounts import audit
from app.beneficiaries import recipient
from app.db import get_db
from app.errors import APIError
from app.models import Account, TransferTemplate, User
from app.schemas import TemplateInput, TemplateOutput
from app.security import limit_recipient_lookup, require_roles

router = APIRouter(prefix="/api/v1/transfer-templates", tags=["templates"])
DB = Annotated[Session, Depends(get_db)]
Customer = Annotated[User, Depends(require_roles("CUSTOMER"))]
MAX_TEMPLATES = 50


@router.get("", response_model=list[TemplateOutput])
def templates(user: Customer, db: DB):
    return list(
        db.scalars(
            select(TransferTemplate)
            .where(TransferTemplate.user_id == user.id)
            .order_by(func.lower(TransferTemplate.name), TransferTemplate.id)
        )
    )


@router.post(
    "",
    response_model=TemplateOutput,
    status_code=201,
    dependencies=[Depends(limit_recipient_lookup)],  # destination check reveals account existence
)
def create_template(payload: TemplateInput, user: Customer, db: DB, request: Request):
    if payload.source_account_id == payload.destination_account_id:
        raise APIError(422, "SAME_ACCOUNT", "Choose a different destination account.")
    try:
        with db.begin():
            db.get(User, user.id, with_for_update=True)  # serialises the per-user count check
            source = db.scalar(
                select(Account).where(
                    Account.id == payload.source_account_id, Account.user_id == user.id
                )
            )
            if source is None or source.status == "CLOSED":
                raise APIError(404, "ACCOUNT_NOT_FOUND", "Account not found.")
            recipient(db, payload.destination_account_id)
            count = db.scalar(
                select(func.count())
                .select_from(TransferTemplate)
                .where(TransferTemplate.user_id == user.id)
            )
            if count >= MAX_TEMPLATES:
                raise APIError(
                    409, "TEMPLATE_LIMIT", f"You can keep up to {MAX_TEMPLATES} templates."
                )
            row = TransferTemplate(user_id=user.id, **payload.model_dump())
            db.add(row)
            db.flush()
            audit(db, user.id, "TEMPLATE_CREATED", "template", row.id, request.state.request_id)
        return row
    except IntegrityError as exc:
        raise APIError(409, "TEMPLATE_EXISTS", "A template with this name already exists.") from exc


@router.delete("/{template_id}", status_code=204)
def delete_template(template_id: uuid.UUID, user: Customer, db: DB, request: Request):
    with db.begin():
        row = db.scalar(
            select(TransferTemplate).where(
                TransferTemplate.id == template_id, TransferTemplate.user_id == user.id
            )
        )
        if row is None:
            raise APIError(404, "TEMPLATE_NOT_FOUND", "Template not found.")
        db.delete(row)
        audit(db, user.id, "TEMPLATE_DELETED", "template", template_id, request.state.request_id)
    return Response(status_code=204)
