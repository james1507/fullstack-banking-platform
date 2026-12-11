import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select

from app import support_api, worker
from app.models import AuditEvent, Transfer
from tests.conftest import auth
from tests.test_platform import PATH, send

MINE = PATH + "/support/tickets"
QUEUE = PATH + "/ops/support/tickets"
TICKET = {"subject": "Where is my money?", "category": "TRANSFER", "body": "  Please check.  "}


def test_thread_status_and_reply_notification(client, headers, db):
    assert send(client, headers, "support-tx-0001").status_code == 201
    transfer = db.scalar(select(Transfer.id))
    opened = client.post(MINE, headers=headers, json={**TICKET, "transfer_id": str(transfer)})
    assert opened.status_code == 201
    ticket = opened.json()
    assert (ticket["status"], ticket["transfer_id"]) == ("OPEN", str(transfer))
    assert [(m["from_staff"], m["body"]) for m in ticket["messages"]] == [(False, "Please check.")]

    ops = auth(client, "operator@example.test")
    [queued] = client.get(QUEUE + "?status=OPEN", headers=ops).json()
    assert (queued["id"], queued["customer_name"]) == (ticket["id"], "Alice")
    reply = client.post(f"{QUEUE}/{ticket['id']}/messages", headers=ops, json={"body": "Posted."})
    assert reply.json()["status"] == "ANSWERED"
    assert client.get(QUEUE + "?status=OPEN", headers=ops).json() == []

    while worker.tick(datetime.now(UTC) + timedelta(minutes=5)):
        pass
    [notice] = client.get(PATH + "/notifications?kind=SUPPORT", headers=headers).json()["items"]
    assert notice["title"] == "Support replied" and "Where is my money?" in notice["body"]

    thread = client.post(
        f"{MINE}/{ticket['id']}/messages", headers=headers, json={"body": "Thanks"}
    )
    assert thread.json()["status"] == "OPEN"
    staff_view = client.get(f"{QUEUE}/{ticket['id']}", headers=ops).json()
    assert [m["from_staff"] for m in staff_view["messages"]] == [False, True, False]
    assert "author_user_id" not in str(staff_view)

    assert client.post(f"{MINE}/{ticket['id']}/close", headers=headers).json()["status"] == "CLOSED"
    assert client.post(f"{MINE}/{ticket['id']}/close", headers=headers).status_code == 200
    for who, url in ((headers, MINE), (ops, QUEUE)):
        late = client.post(f"{url}/{ticket['id']}/messages", headers=who, json={"body": "x"})
        assert (late.status_code, late.json()["error"]["code"]) == (409, "TICKET_CLOSED")
    actions = db.scalars(
        select(AuditEvent.action)
        .where(AuditEvent.target_type == "support_ticket")
        .order_by(AuditEvent.created_at)
    ).all()
    assert actions == ["SUPPORT_OPENED", "SUPPORT_REPLIED", "SUPPORT_MESSAGE", "SUPPORT_CLOSED"]


def test_tickets_are_private_and_validated(client, headers, db):
    bob = auth(client, "bob@example.test")
    ticket = client.post(MINE, headers=headers, json=TICKET).json()
    assert client.get(MINE, headers=bob).json() == []
    for path in ("", "/messages", "/close"):
        method = client.get if not path else client.post
        kwargs = {"json": {"body": "hi"}} if path == "/messages" else {}
        assert method(f"{MINE}/{ticket['id']}{path}", headers=bob, **kwargs).status_code == 404
    for bad in (
        {"transfer_id": str(uuid.uuid4())},
        {"category": "SPAM"},
        {"subject": ""},
        {"body": "   "},
        {"body": "x" * 2001},
        {"status": "CLOSED"},
    ):
        response = client.post(MINE, headers=headers, json={**TICKET, **bad})
        assert response.status_code in (404, 422), bad
    for role in ("auditor@example.test", "bob@example.test"):
        assert client.get(QUEUE, headers=auth(client, role)).status_code == 403
    assert client.get(MINE, headers=auth(client, "operator@example.test")).status_code == 403


def test_the_receiver_may_attach_a_transfer_too(client, headers, db):
    bob = auth(client, "bob@example.test")
    assert send(client, headers, "support-tx-0002").status_code == 201
    transfer = str(db.scalar(select(Transfer.id)))
    assert (
        client.post(MINE, headers=bob, json={**TICKET, "transfer_id": transfer}).status_code == 201
    )


def test_open_ticket_limit(client, headers, monkeypatch):
    monkeypatch.setattr(support_api, "MAX_OPEN_TICKETS", 1)
    first = client.post(MINE, headers=headers, json=TICKET).json()
    assert client.post(MINE, headers=headers, json=TICKET).json()["error"]["code"] == (
        "TOO_MANY_OPEN_TICKETS"
    )
    client.post(f"{MINE}/{first['id']}/close", headers=headers)
    assert client.post(MINE, headers=headers, json=TICKET).status_code == 201
