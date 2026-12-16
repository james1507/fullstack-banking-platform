"""Owner-scoped categories, per-user annotations and exact monthly aggregates.

Annotations are keyed by (user, transfer): sender and recipient categorise the same
committed transfer independently, and no transfer fact is ever rewritten.
"""

import uuid
from datetime import date, datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import case, delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.accounts import audit
from app.db import get_db
from app.errors import APIError
from app.models import (
    Account,
    Budget,
    BudgetAlert,
    Category,
    OutboxEvent,
    Transfer,
    TransferAnnotation,
    User,
)
from app.reporting import period, timezone_for
from app.repositories import owned_account, visible_query
from app.schemas import (
    AnnotationInput,
    BudgetInput,
    CategoryInput,
    CategoryOutput,
    MonthlyAnalytics,
    MonthTotals,
)
from app.security import require_roles

router = APIRouter(prefix="/api/v1", tags=["analytics"])
DB = Annotated[Session, Depends(get_db)]
Customer = Annotated[User, Depends(require_roles("CUSTOMER"))]
MAX_ANALYTICS_ROWS = 5000
ITEM_LIMIT = 100
THRESHOLDS = (80, 100)
MONTH = r"^[0-9]{4}-(0[1-9]|1[0-2])$"
DUPLICATE = ("CATEGORY_EXISTS", "You already have a category with this name.")


def owned_category(db, owner_id, category_id):
    row = db.scalar(
        select(Category).where(Category.id == category_id, Category.user_id == owner_id)
    )
    if row is None:
        raise APIError(404, "CATEGORY_NOT_FOUND", "Category not found.")
    return row


@router.get("/categories", response_model=list[CategoryOutput])
def categories(user: Customer, db: DB):
    return list(
        db.scalars(
            select(Category)
            .where(Category.user_id == user.id)
            .order_by(func.lower(Category.name), Category.id)
            .limit(100)
        )
    )


@router.post("/categories", response_model=CategoryOutput, status_code=201)
def create_category(payload: CategoryInput, user: Customer, db: DB, request: Request):
    try:
        with db.begin():
            row = Category(user_id=user.id, name=payload.name)
            db.add(row)
            db.flush()
            audit(db, user.id, "CATEGORY_CREATED", "category", row.id, request.state.request_id)
        return row
    except IntegrityError as exc:
        raise APIError(409, *DUPLICATE) from exc


@router.patch("/categories/{category_id}", response_model=CategoryOutput)
def rename_category(
    category_id: uuid.UUID, payload: CategoryInput, user: Customer, db: DB, request: Request
):
    try:
        with db.begin():
            row = owned_category(db, user.id, category_id)
            row.name = payload.name
            audit(db, user.id, "CATEGORY_UPDATED", "category", row.id, request.state.request_id)
        return row
    except IntegrityError as exc:
        raise APIError(409, *DUPLICATE) from exc


@router.delete("/categories/{category_id}", status_code=204)
def delete_category(category_id: uuid.UUID, user: Customer, db: DB, request: Request):
    with db.begin():
        row = owned_category(db, user.id, category_id)
        # Annotations cascade: affected transfers return to "Uncategorized".
        db.delete(row)
        audit(db, user.id, "CATEGORY_DELETED", "category", category_id, request.state.request_id)


@router.put("/transfers/{transfer_id}/category")
def annotate(
    transfer_id: uuid.UUID, payload: AnnotationInput, user: Customer, db: DB, request: Request
):
    with db.begin():
        transfer = db.scalar(visible_query(user.id).where(Transfer.id == transfer_id))
        if transfer is None:
            raise APIError(404, "TRANSFER_NOT_FOUND", "Transfer not found.")
        owner_key = (TransferAnnotation.user_id == user.id) & (
            TransferAnnotation.transfer_id == transfer_id
        )
        if payload.category_id is None:
            db.execute(delete(TransferAnnotation).where(owner_key))
        else:
            owned_category(db, user.id, payload.category_id)
            db.execute(
                insert(TransferAnnotation)
                .values(user_id=user.id, transfer_id=transfer_id, category_id=payload.category_id)
                .on_conflict_do_update(
                    index_elements=["user_id", "transfer_id"],
                    set_={"category_id": payload.category_id, "updated_at": func.now()},
                )
            )
            month = transfer.created_at.astimezone(timezone_for(user.timezone)).strftime("%Y-%m")
            evaluate_budget(db, user, payload.category_id, month, request.state.request_id)
    return {"transfer_id": transfer_id, "category_id": payload.category_id}


def month_bounds(month, timezone):
    first = date.fromisoformat(month + "-01")
    last = (first.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
    start, end, _ = period(first, last, timezone)
    return start, end


def category_spending(db, user_id, category_id, start, end):
    """Spending = out of any owned account to a non-owned one, tagged by this user."""
    owned = select(Account.id).where(Account.user_id == user_id)
    return int(
        db.scalar(
            select(func.coalesce(func.sum(Transfer.amount_vnd), 0))
            .join(TransferAnnotation, TransferAnnotation.transfer_id == Transfer.id)
            .where(
                TransferAnnotation.user_id == user_id,
                TransferAnnotation.category_id == category_id,
                Transfer.source_account_id.in_(owned),
                Transfer.destination_account_id.not_in(owned),
                Transfer.created_at >= start,
                Transfer.created_at < end,
            )
        )
    )


def evaluate_budget(db, user, category_id, month, request_id):
    # Row lock serialises concurrent taggings, so the sum below sees every committed one.
    budget = db.scalar(select(Budget).where(Budget.category_id == category_id).with_for_update())
    if budget is None:
        return
    spent = category_spending(db, user.id, category_id, *month_bounds(month, user.timezone))
    for threshold in THRESHOLDS:
        if spent * 100 < budget.limit_vnd * threshold:
            continue
        # shortcut: one alert per budget/month/threshold, even if the limit is raised later.
        alert_id = db.scalar(
            insert(BudgetAlert)
            .values(
                id=uuid.uuid4(),
                budget_id=budget.id,
                month=month,
                threshold=threshold,
                spent_vnd=spent,
                limit_vnd=budget.limit_vnd,
            )
            .on_conflict_do_nothing(index_elements=["budget_id", "month", "threshold"])
            .returning(BudgetAlert.id)
        )
        if alert_id is not None:
            db.add(
                OutboxEvent(
                    user_id=user.id,
                    kind="BUDGET_THRESHOLD",
                    entity_id=alert_id,
                    request_id=request_id,
                )
            )


@router.put("/categories/{category_id}/budget")
def set_budget(
    category_id: uuid.UUID, payload: BudgetInput, user: Customer, db: DB, request: Request
):
    with db.begin():
        owned_category(db, user.id, category_id)
        db.execute(
            insert(Budget)
            .values(
                id=uuid.uuid4(), user_id=user.id, category_id=category_id, **payload.model_dump()
            )
            .on_conflict_do_update(
                index_elements=["category_id"],
                set_={"limit_vnd": payload.limit_vnd, "updated_at": func.now()},
            )
        )
        audit(
            db,
            user.id,
            "BUDGET_SET",
            "category",
            category_id,
            request.state.request_id,
            limit_vnd=str(payload.limit_vnd),
        )
        month = datetime.now(timezone_for(user.timezone)).strftime("%Y-%m")
        evaluate_budget(db, user, category_id, month, request.state.request_id)
    return {"category_id": category_id, "limit_vnd": str(payload.limit_vnd)}


@router.delete("/categories/{category_id}/budget", status_code=204)
def remove_budget(category_id: uuid.UUID, user: Customer, db: DB, request: Request):
    with db.begin():
        owned_category(db, user.id, category_id)
        db.execute(delete(Budget).where(Budget.category_id == category_id))
        audit(db, user.id, "BUDGET_REMOVED", "category", category_id, request.state.request_id)


def classify(transfer, scope, owned):
    """Spending/income only cross the boundary of the user's own accounts."""
    if transfer.source_account_id in scope and transfer.destination_account_id not in owned:
        return "SPENDING"
    if transfer.destination_account_id in scope and transfer.source_account_id not in owned:
        return "INCOME"
    return "INTERNAL"


@router.get("/analytics/monthly", response_model=MonthlyAnalytics)
def monthly(
    user: Customer,
    db: DB,
    month: str = Query(pattern=MONTH),
    account_id: uuid.UUID | None = None,
    timezone: str | None = Query(None, max_length=64),
):
    timezone = timezone or user.timezone
    start, end = month_bounds(month, timezone)
    owned = set(db.scalars(select(Account.id).where(Account.user_id == user.id)))
    if account_id is not None:
        owned_account(db, user.id, account_id)
    scope = {account_id} if account_id else owned
    query = (
        visible_query(user.id, account_id)
        .add_columns(Category.id, Category.name)
        .outerjoin(
            TransferAnnotation,
            (TransferAnnotation.transfer_id == Transfer.id)
            & (TransferAnnotation.user_id == user.id),
        )
        .outerjoin(Category, Category.id == TransferAnnotation.category_id)
        .where(Transfer.created_at >= start, Transfer.created_at < end)
        .order_by(Transfer.created_at.desc(), Transfer.id.desc())
        .limit(MAX_ANALYTICS_ROWS + 1)
    )
    # One statement, one snapshot: totals, breakdown and items cannot disagree.
    rows = db.execute(query).all()
    if len(rows) > MAX_ANALYTICS_ROWS:
        raise APIError(
            422,
            "ANALYTICS_LIMIT_EXCEEDED",
            "This month has more than 5,000 transfers; choose a single account.",
        )
    totals = {"SPENDING": 0, "INCOME": 0, "INTERNAL": 0}
    groups = {}
    items = []
    for transfer, category_id, name in rows:
        kind = classify(transfer, scope, owned)
        totals[kind] += transfer.amount_vnd
        if kind != "INTERNAL":
            group = groups.setdefault(
                category_id, {"name": name or "Uncategorized", "SPENDING": 0, "INCOME": 0, "n": 0}
            )
            group[kind] += transfer.amount_vnd
            group["n"] += 1
        if len(items) < ITEM_LIMIT:
            items.append(
                {
                    "id": transfer.id,
                    "reference": transfer.reference,
                    "amount_vnd": transfer.amount_vnd,
                    "kind": kind,
                    "category_id": category_id,
                    "memo": transfer.memo,
                    "created_at": transfer.created_at,
                }
            )
    return {
        "month": month,
        "timezone": timezone,
        "account_id": account_id,
        "spending_vnd": str(totals["SPENDING"]),
        "income_vnd": str(totals["INCOME"]),
        "internal_vnd": str(totals["INTERNAL"]),
        "net_vnd": str(totals["INCOME"] - totals["SPENDING"]),
        "transfer_count": len(rows),
        "categories": sorted(
            (
                {
                    "category_id": key,
                    "name": group["name"],
                    "spending_vnd": str(group["SPENDING"]),
                    "income_vnd": str(group["INCOME"]),
                    "transfer_count": group["n"],
                }
                for key, group in groups.items()
            ),
            key=lambda row: (-int(row["spending_vnd"]), row["name"].lower()),
        ),
        "budgets": [
            {
                "category_id": category_id,
                "name": name,
                "limit_vnd": str(limit),
                "spent_vnd": str(category_spending(db, user.id, category_id, start, end)),
            }
            for category_id, name, limit in db.execute(
                select(Category.id, Category.name, Budget.limit_vnd)
                .join(Budget, Budget.category_id == Category.id)
                .where(Category.user_id == user.id)
                .order_by(func.lower(Category.name))
            )
        ],
        "items": items,
    }


def recent_months(today, count):
    """The `count` calendar months ending with today's, oldest first."""
    index = today.year * 12 + today.month - 1
    return [f"{i // 12:04d}-{i % 12 + 1:02d}" for i in range(index - count + 1, index + 1)]


@router.get("/analytics/trend", response_model=list[MonthTotals])
def trend(user: Customer, db: DB, months: int = Query(6, ge=1, le=12)):
    """Monthly spending/income across all owned accounts in the user's timezone."""
    zone = timezone_for(user.timezone)
    labels = recent_months(datetime.now(zone).date(), months)
    start, _ = month_bounds(labels[0], user.timezone)
    _, end = month_bounds(labels[-1], user.timezone)
    owned = select(Account.id).where(Account.user_id == user.id)
    out = Transfer.source_account_id.in_(owned) & Transfer.destination_account_id.not_in(owned)
    into = Transfer.destination_account_id.in_(owned) & Transfer.source_account_id.not_in(owned)
    month = func.to_char(func.timezone(user.timezone, Transfer.created_at), "YYYY-MM")
    rows = db.execute(
        select(
            month,
            func.sum(case((out, Transfer.amount_vnd), else_=0)),
            func.sum(case((into, Transfer.amount_vnd), else_=0)),
        )
        .where(out | into, Transfer.created_at >= start, Transfer.created_at < end)
        .group_by(month)
    ).all()
    found = {label: (spent, earned) for label, spent, earned in rows}
    return [
        {
            "month": label,
            "spending_vnd": str(found.get(label, (0, 0))[0]),
            "income_vnd": str(found.get(label, (0, 0))[1]),
        }
        for label in labels
    ]
