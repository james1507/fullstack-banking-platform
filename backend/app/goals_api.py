"""Savings goals: progress is the linked account's balance, so there is nothing to reconcile."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.accounts import audit
from app.db import get_db
from app.errors import APIError
from app.models import Account, SavingsGoal, User
from app.schemas import GoalInput, GoalOutput
from app.security import require_roles

router = APIRouter(prefix="/api/v1/savings-goals", tags=["goals"])
DB = Annotated[Session, Depends(get_db)]
Customer = Annotated[User, Depends(require_roles("CUSTOMER"))]
MAX_GOALS = 20


def output(goal, account):
    return {
        "id": goal.id,
        "account_id": account.id,
        "account_name": account.name,
        "account_status": account.status,
        "name": goal.name,
        "target_vnd": goal.target_vnd,
        "balance_vnd": account.balance_vnd,
        "target_date": goal.target_date,
        "reached": account.balance_vnd >= goal.target_vnd,
        "created_at": goal.created_at,
    }


@router.get("", response_model=list[GoalOutput])
def goals(user: Customer, db: DB):
    rows = db.execute(
        select(SavingsGoal, Account)
        .join(Account, Account.id == SavingsGoal.account_id)
        .where(SavingsGoal.user_id == user.id)
        .order_by(func.lower(SavingsGoal.name), SavingsGoal.id)
    ).all()
    return [output(goal, account) for goal, account in rows]


@router.post("", response_model=GoalOutput, status_code=201)
def create_goal(payload: GoalInput, user: Customer, db: DB, request: Request):
    try:
        with db.begin():
            db.get(User, user.id, with_for_update=True)  # serialises the per-user count check
            account = db.scalar(
                select(Account).where(Account.id == payload.account_id, Account.user_id == user.id)
            )
            if account is None or account.status == "CLOSED":
                raise APIError(404, "ACCOUNT_NOT_FOUND", "Account not found.")
            count = db.scalar(
                select(func.count()).select_from(SavingsGoal).where(SavingsGoal.user_id == user.id)
            )
            if count >= MAX_GOALS:
                raise APIError(409, "GOAL_LIMIT", f"You can keep up to {MAX_GOALS} goals.")
            goal = SavingsGoal(user_id=user.id, **payload.model_dump())
            db.add(goal)
            db.flush()
            db.refresh(goal)
            audit(db, user.id, "GOAL_CREATED", "goal", goal.id, request.state.request_id)
        return output(goal, account)
    except IntegrityError as exc:
        raise APIError(
            409,
            "GOAL_EXISTS",
            "This account already has a goal; one per account keeps totals honest.",
        ) from exc


@router.delete("/{goal_id}", status_code=204)
def delete_goal(goal_id: uuid.UUID, user: Customer, db: DB, request: Request):
    with db.begin():
        goal = db.scalar(
            select(SavingsGoal).where(SavingsGoal.id == goal_id, SavingsGoal.user_id == user.id)
        )
        if goal is None:
            raise APIError(404, "GOAL_NOT_FOUND", "Goal not found.")
        db.delete(goal)
        audit(db, user.id, "GOAL_DELETED", "goal", goal_id, request.state.request_id)
    return Response(status_code=204)
