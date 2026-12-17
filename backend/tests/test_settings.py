import uuid
from datetime import UTC, datetime, timedelta

import jwt
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError

from app import worker
from app.config import settings
from app.main import app
from app.models import AuditEvent, Notification, OutboxEvent
from tests.conftest import ORIGIN, auth
from tests.test_platform import PATH, send

PASSWORD = "DemoPass123!"
NEW_PASSWORD = "A-much-longer-passphrase-42"


def device(agent):
    client = TestClient(app, headers=ORIGIN)
    client.__enter__()
    client.headers["User-Agent"] = agent  # TestClient's own default would win if passed above
    return client, auth(client)


def test_revoked_session_kills_access_token_immediately(client):
    phone, phone_auth = device("Phone browser")
    laptop, laptop_auth = device("Laptop browser")
    sessions = laptop.get(PATH + "/auth/sessions", headers=laptop_auth).json()
    assert [(row["user_agent"], row["current"]) for row in sessions] == [
        ("Laptop browser", True),
        ("Phone browser", False),
    ]
    phone_id = sessions[1]["id"]
    bob = auth(client, "bob@example.test")
    assert client.delete(f"{PATH}/auth/sessions/{phone_id}", headers=bob).status_code == 404

    assert laptop.delete(f"{PATH}/auth/sessions/{phone_id}", headers=laptop_auth).status_code == 204
    # The phone's unexpired access token and its refresh cookie are both dead now.
    assert phone.get(PATH + "/accounts", headers=phone_auth).status_code == 401
    assert phone.post(PATH + "/auth/refresh").status_code == 401
    assert laptop.get(PATH + "/accounts", headers=laptop_auth).status_code == 200
    assert laptop.delete(f"{PATH}/auth/sessions/{phone_id}", headers=laptop_auth).status_code == 404
    # Rotation keeps the same session identity and its label.
    assert laptop.post(PATH + "/auth/refresh").status_code == 200
    assert [
        row["id"] for row in laptop.get(PATH + "/auth/sessions", headers=laptop_auth).json()
    ] == [sessions[0]["id"]]


def test_token_without_live_session_is_rejected(client):
    now = datetime.now(UTC)
    claims = {
        "sub": "10000000-0000-4000-8000-000000000001",
        "iat": now,
        "exp": now + timedelta(minutes=2),
        "iss": "banking-demo",
        "aud": "banking-web",
        "jti": str(uuid.uuid4()),
    }
    for extra in ({}, {"sid": str(uuid.uuid4())}):
        token = jwt.encode({**claims, **extra}, settings().jwt_secret, algorithm="HS256")
        response = client.get(PATH + "/accounts", headers={"Authorization": "Bearer " + token})
        assert response.status_code == 401


def test_password_change_signs_out_other_devices_only(client, db):
    other, other_auth = device("Other device")
    current = auth(client)
    url = PATH + "/auth/password"
    weak = client.post(
        url, headers=current, json={"current_password": PASSWORD, "new_password": "short"}
    )
    assert weak.status_code == 422
    same = client.post(
        url, headers=current, json={"current_password": PASSWORD, "new_password": PASSWORD}
    )
    assert same.json()["error"]["code"] == "PASSWORD_UNCHANGED"
    wrong = client.post(
        url, headers=current, json={"current_password": "nope", "new_password": NEW_PASSWORD}
    )
    assert wrong.status_code == 403
    ok = client.post(
        url, headers=current, json={"current_password": PASSWORD, "new_password": NEW_PASSWORD}
    )
    assert ok.status_code == 204
    assert client.get(PATH + "/accounts", headers=current).status_code == 200
    assert other.get(PATH + "/accounts", headers=other_auth).status_code == 401
    old = client.post(
        PATH + "/auth/login", json={"email": "alice@example.test", "password": PASSWORD}
    )
    assert old.status_code == 401
    new = client.post(
        PATH + "/auth/login", json={"email": "alice@example.test", "password": NEW_PASSWORD}
    )
    assert new.status_code == 200
    audit = db.scalar(select(AuditEvent).where(AuditEvent.action == "PASSWORD_CHANGED"))
    assert audit.safe_metadata == {"revoked_sessions": 1}
    assert NEW_PASSWORD not in str(audit.safe_metadata)


def test_password_attempts_are_rate_limited(client, headers):
    body = {"current_password": "wrong-password", "new_password": NEW_PASSWORD}
    codes = [
        client.post(PATH + "/auth/password", headers=headers, json=body).status_code
        for _ in range(6)
    ]
    assert codes == [403] * 5 + [429]


def test_revoke_others_keeps_current(client):
    for name in ("A", "B"):
        device(name)
    current = auth(client)
    result = client.post(PATH + "/auth/sessions/revoke-others", headers=current)
    assert result.json() == {"revoked": 2}
    assert len(client.get(PATH + "/auth/sessions", headers=current).json()) == 1


def test_profile_update_validation_and_muted_delivery(client, headers, db):
    url = PATH + "/auth/me"
    for bad in (
        {"timezone": "Mars/Base"},
        {"display_name": ""},
        {"muted_notification_kinds": ["SPAM"]},
        {"role": "OPERATIONS"},
        {"email": "x@example.test"},
        {"locale": "fr"},
    ):
        assert client.patch(url, headers=headers, json=bad).status_code == 422, bad
    updated = client.patch(
        url,
        headers=headers,
        json={
            "display_name": "Alice N.",
            "timezone": "Europe/London",
            "muted_notification_kinds": ["TRANSFER_POSTED", "TRANSFER_POSTED"],
        },
    ).json()
    assert (updated["display_name"], updated["timezone"], updated["role"]) == (
        "Alice N.",
        "Europe/London",
        "CUSTOMER",
    )
    assert updated["muted_notification_kinds"] == ["TRANSFER_POSTED"]
    assert updated["locale"] == "en"
    assert client.patch(url, headers=headers, json={"locale": "vi"}).json()["locale"] == "vi"
    assert client.get(url, headers=headers).json()["locale"] == "vi"
    with pytest.raises(IntegrityError):  # the database refuses unsupported locales too
        db.execute(text("UPDATE users SET locale = 'fr'"))
    db.rollback()

    assert send(client, headers, "m7-muted-00001").status_code == 201
    while worker.tick(datetime.now(UTC) + timedelta(minutes=5)):
        pass
    db.expire_all()
    states = dict(db.execute(select(OutboxEvent.user_id, OutboxEvent.state)).all())
    assert sorted(states.values()) == ["DELIVERED", "SUPPRESSED"]
    owners = {row.user_id for row in db.scalars(select(Notification))}
    assert len(owners) == 1  # only Bob, who did not opt out, received an inbox entry
    assert client.get(PATH + "/notifications", headers=headers).json()["items"] == []
