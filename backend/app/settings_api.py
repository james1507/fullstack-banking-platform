"""Profile, password and session management for any signed-in role."""

import uuid
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.accounts import audit, notify
from app.db import get_db
from app.errors import APIError
from app.models import RefreshSession, User
from app.reporting import timezone_for
from app.schemas import PasswordChange, ProfileUpdate, SessionOutput, UserOutput
from app.security import current_user, limit_password_change, password_hasher, verify_password

router = APIRouter(prefix="/api/v1/auth", tags=["settings"])
DB = Annotated[Session, Depends(get_db)]
Actor = Annotated[User, Depends(current_user)]


def live_families(user_id, now):
    return (
        select(
            RefreshSession.family_id,
            func.min(RefreshSession.created_at),
            func.max(RefreshSession.created_at),
            func.max(RefreshSession.expires_at),
        )
        .where(RefreshSession.user_id == user_id)
        .group_by(RefreshSession.family_id)
        .having(
            func.count().filter(
                RefreshSession.revoked_at.is_(None), RefreshSession.expires_at > now
            )
            > 0
        )
    )


def revoke(db, user_id, now, only=None, keep=None):
    query = update(RefreshSession).where(
        RefreshSession.user_id == user_id, RefreshSession.revoked_at.is_(None)
    )
    if only is not None:
        query = query.where(RefreshSession.family_id == only)
    if keep is not None:
        query = query.where(RefreshSession.family_id != keep)
    return db.execute(query.values(revoked_at=now)).rowcount


@router.patch("/me", response_model=UserOutput)
def update_profile(payload: ProfileUpdate, user: Actor, db: DB, request: Request):
    changes = payload.model_dump(exclude_none=True)
    if "timezone" in changes:
        timezone_for(changes["timezone"])
    if "muted_notification_kinds" in changes:
        changes["muted_notification_kinds"] = sorted(set(changes["muted_notification_kinds"]))
    with db.begin():
        row = db.get(User, user.id, with_for_update=True)
        for key, value in changes.items():
            setattr(row, key, value)
        audit(
            db,
            user.id,
            "PROFILE_UPDATED",
            "user",
            user.id,
            request.state.request_id,
            fields=sorted(changes),
        )
    return row


@router.post("/password", status_code=204, dependencies=[Depends(limit_password_change)])
def change_password(payload: PasswordChange, user: Actor, db: DB, request: Request):
    if payload.new_password == payload.current_password:
        raise APIError(
            422, "PASSWORD_UNCHANGED", "Choose a password different from the current one."
        )
    with db.begin():
        row = db.get(User, user.id, with_for_update=True)
        if not verify_password(row, payload.current_password):
            raise APIError(403, "INVALID_CREDENTIALS", "Current password is incorrect.")
        row.password_hash = password_hasher.hash(payload.new_password)
        # Every other device must sign in again; this one stays signed in.
        revoked = revoke(db, user.id, datetime.now(UTC), keep=user.session_id)
        event = audit(
            db,
            user.id,
            "PASSWORD_CHANGED",
            "user",
            user.id,
            request.state.request_id,
            revoked_sessions=revoked,
        )
        notify(db, user, "SECURITY", event, request.state.request_id)
    return Response(status_code=204)


@router.get("/sessions", response_model=list[SessionOutput])
def sessions(user: Actor, db: DB):
    now = datetime.now(UTC)
    rows = db.execute(live_families(user.id, now)).all()
    agents = dict(
        db.execute(
            select(RefreshSession.family_id, RefreshSession.user_agent)
            .where(
                RefreshSession.family_id.in_([row[0] for row in rows]),
                RefreshSession.user_id == user.id,
            )
            .distinct()
        ).all()
    )
    return sorted(
        (
            {
                "id": family,
                "user_agent": agents.get(family),
                "created_at": created,
                "last_active_at": last,
                "expires_at": expires,
                "current": family == user.session_id,
            }
            for family, created, last, expires in rows
        ),
        key=lambda row: (not row["current"], -row["last_active_at"].timestamp()),
    )


@router.delete("/sessions/{session_id}", status_code=204)
def revoke_session(session_id: uuid.UUID, user: Actor, db: DB, request: Request):
    with db.begin():
        if not revoke(db, user.id, datetime.now(UTC), only=session_id):
            raise APIError(404, "SESSION_NOT_FOUND", "Session not found or already signed out.")
        event = audit(
            db, user.id, "SESSION_REVOKED", "session", session_id, request.state.request_id
        )
        notify(db, user, "SECURITY", event, request.state.request_id)
    return Response(status_code=204)


@router.post("/sessions/revoke-others")
def revoke_others(user: Actor, db: DB, request: Request):
    with db.begin():
        count = revoke(db, user.id, datetime.now(UTC), keep=user.session_id)
        event = audit(
            db,
            user.id,
            "SESSIONS_REVOKED",
            "user",
            user.id,
            request.state.request_id,
            revoked_sessions=count,
        )
        if count:
            notify(db, user, "SECURITY", event, request.state.request_id)
    return {"revoked": count}
