from datetime import UTC, datetime, timedelta

from sqlalchemy import select, update

from app import worker
from app.models import AuditEvent, Notification, OutboxEvent
from tests.conftest import auth
from tests.test_platform import PATH, send

REASON = {"reason": "DEPENDENCY_RECOVERED"}


def operator(client):
    return auth(client, "operator@example.test")


def test_dead_letter_is_visible_requeued_once_and_delivered(client, headers, db):
    assert send(client, headers, "m8-dead-letter-1").status_code == 201
    event = db.scalars(select(OutboxEvent).order_by(OutboxEvent.id)).first()
    db.execute(
        update(OutboxEvent)
        .where(OutboxEvent.id == event.id)
        .values(state="DEAD_LETTER", attempt_count=5, last_error_code="RETRY_EXHAUSTED")
    )
    db.commit()
    ops = operator(client)
    view = client.get(PATH + "/ops/queues", headers=ops).json()
    assert view["outbox"] == {"DEAD_LETTER": 1, "PENDING": 1}
    assert [row["id"] for row in view["dead_letters"]] == [str(event.id)]
    assert "user_id" not in view["dead_letters"][0]
    url = f"{PATH}/ops/outbox/{event.id}/requeue"
    for role in (headers, auth(client, "auditor@example.test")):
        assert client.get(PATH + "/ops/queues", headers=role).status_code == 403
        assert client.post(url, headers=role, json=REASON).status_code == 403
    assert client.post(url, headers=ops, json={"reason": "free text"}).status_code == 422

    assert client.post(url, headers=ops, json=REASON).json()["state"] == "PENDING"
    assert client.post(url, headers=ops, json=REASON).status_code == 409
    while worker.tick(datetime.now(UTC) + timedelta(minutes=5)):
        pass
    db.expire_all()
    assert db.get(OutboxEvent, event.id).state == "DELIVERED"
    assert db.scalar(select(Notification).where(Notification.event_id == event.id))
    audit = db.scalar(select(AuditEvent).where(AuditEvent.action == "OUTBOX_REQUEUED"))
    assert audit.safe_metadata == {"reason": "DEPENDENCY_RECOVERED", "kind": "TRANSFER_POSTED"}


def test_heartbeat_staleness_and_metrics(client, db):
    ops = operator(client)
    now = datetime.now(UTC)
    worker.beat("worker-a:1", now - timedelta(minutes=5), 7, now)
    worker.beat("worker-b:2", now - timedelta(minutes=5), 3, now - timedelta(minutes=2))
    workers = {
        row["worker_id"]: row
        for row in client.get(PATH + "/ops/queues", headers=ops).json()["workers"]
    }
    assert (workers["worker-a:1"]["stale"], workers["worker-a:1"]["jobs_handled"]) == (False, 7)
    assert workers["worker-b:2"]["stale"] is True
    worker.beat("worker-b:2", now - timedelta(minutes=5), 4, now)  # upsert, not a new row
    worker.beat("gone:3", now - timedelta(days=3), 1, now - timedelta(days=2))
    ids = [
        row["worker_id"] for row in client.get(PATH + "/ops/queues", headers=ops).json()["workers"]
    ]
    assert sorted(ids) == ["worker-a:1", "worker-b:2"]

    response = client.get(PATH + "/ops/metrics", headers=ops)
    assert response.headers["content-type"].startswith("text/plain")
    assert "# TYPE moneta_outbox_events gauge" in response.text
    assert 'moneta_worker_heartbeat_age_seconds{worker="worker-a:1"}' in response.text
    assert "moneta_outbox_oldest_pending_seconds 0" in response.text
    assert client.get(PATH + "/ops/metrics").status_code == 401


def test_failing_delivery_backs_off_then_dead_letters_without_touching_money(
    client, headers, db, monkeypatch
):
    from sqlalchemy.exc import OperationalError

    from tests.test_platform import balances

    assert send(client, headers, "m8-delivery-down").status_code == 201
    posted = balances(db)
    event = db.scalars(select(OutboxEvent).order_by(OutboxEvent.id)).first()
    # Follow one event: the recipient's notice is taken out of the queue.
    db.execute(update(OutboxEvent).where(OutboxEvent.id != event.id).values(state="SUPPRESSED"))
    db.commit()
    original, failures = worker.deliver_event, []

    def flaky(row_id, token, now):
        if len(failures) < worker.MAX_ATTEMPTS:
            failures.append(now)
            raise OperationalError("deliver", {}, Exception("notification store down"))
        original(row_id, token, now)

    monkeypatch.setattr(worker, "deliver_event", flaky)
    now, delays = datetime.now(UTC), []
    for _ in range(worker.MAX_ATTEMPTS + 1):
        now += timedelta(minutes=10)
        assert worker.tick(now)
        db.expire_all()
        row = db.get(OutboxEvent, event.id)
        if row.state == "RETRYABLE":
            delays.append((row.available_at - now).total_seconds())
    assert len(failures) == worker.MAX_ATTEMPTS
    # Exponential backoff with up to one second of jitter: 2, 4, 8, 16, 32 seconds.
    assert [int(d) for d in delays] == [2, 4, 8, 16, 32]
    assert (row.state, row.attempt_count, row.last_error_code) == (
        "DEAD_LETTER",
        worker.MAX_ATTEMPTS,
        "RETRY_EXHAUSTED",
    )
    assert not worker.tick(now + timedelta(hours=1)), "a dead letter is never claimed again"
    assert db.scalar(select(Notification).where(Notification.event_id == event.id)) is None
    assert balances(db) == posted
    queues = client.get(PATH + "/ops/queues", headers=operator(client)).json()
    assert [r["id"] for r in queues["dead_letters"]] == [str(event.id)]
