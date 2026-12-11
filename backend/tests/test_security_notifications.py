from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select

from app import worker
from app.models import OutboxEvent
from app.seed import ALICE
from tests.conftest import auth
from tests.test_platform import PATH
from tests.test_settings import NEW_PASSWORD, PASSWORD, device


def drain():
    while worker.tick(datetime.now(UTC) + timedelta(minutes=5)):
        pass


def inbox(client, headers, kind=""):
    url = PATH + "/notifications" + (f"?kind={kind}" if kind else "")
    return [(n["title"], n["body"]) for n in client.get(url, headers=headers).json()["items"]]


def test_freeze_and_unfreeze_reach_the_owner_and_cannot_be_muted(client, headers):
    muted = client.patch(
        PATH + "/auth/me",
        headers=headers,
        json={
            "muted_notification_kinds": ["TRANSFER_POSTED", "SCHEDULE_OUTCOME", "BUDGET_THRESHOLD"]
        },
    )
    assert muted.status_code == 200
    for kind in ("ACCOUNT_STATUS", "SECURITY"):
        body = {"muted_notification_kinds": [kind]}
        assert client.patch(PATH + "/auth/me", headers=headers, json=body).status_code == 422
    ops = auth(client, "operator@example.test")
    url = f"{PATH}/ops/accounts/{ALICE}"
    assert (
        client.post(url + "/freeze", headers=ops, json={"reason": "RISK_REVIEW"}).status_code == 200
    )
    assert (
        client.post(url + "/unfreeze", headers=ops, json={"reason": "RISK_REVIEW"}).status_code
        == 200
    )
    drain()
    [unfrozen, frozen] = inbox(client, headers, "ACCOUNT_STATUS")
    assert frozen[0] == "Account frozen" and "for a risk review" in frozen[1]
    assert unfrozen[0] == "Account unfrozen" and "available again" in unfrozen[1]
    assert inbox(client, headers, "SECURITY") == []


def test_password_change_and_device_sign_out_notify_the_customer(client, db):
    phone, _ = device("Phone")
    current = auth(client)
    assert client.post(PATH + "/auth/sessions/revoke-others", headers=current).json() == {
        "revoked": 1
    }
    # Nothing to revoke: no message.
    assert client.post(PATH + "/auth/sessions/revoke-others", headers=current).json() == {
        "revoked": 0
    }
    device("Tablet")
    tablet = client.get(PATH + "/auth/sessions", headers=current).json()[1]["id"]
    assert client.delete(f"{PATH}/auth/sessions/{tablet}", headers=current).status_code == 204
    body = {"current_password": PASSWORD, "new_password": NEW_PASSWORD}
    assert client.post(PATH + "/auth/password", headers=current, json=body).status_code == 204
    drain()
    titles = [title for title, _ in inbox(client, current, "SECURITY")]
    assert titles == ["Password changed", "Device signed out", "Device signed out"]
    assert "0 other device(s)" in inbox(client, current, "SECURITY")[0][1]


def test_staff_security_changes_queue_nothing(client, db):
    ops = auth(client, "operator@example.test")
    body = {"current_password": PASSWORD, "new_password": NEW_PASSWORD}
    assert client.post(PATH + "/auth/password", headers=ops, json=body).status_code == 204
    assert db.scalar(select(func.count()).select_from(OutboxEvent)) == 0
