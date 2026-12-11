import uuid

from sqlalchemy import func, select

from app import templates_api
from app.models import AuditEvent, Transfer
from app.seed import ALICE, BOB
from tests.conftest import auth
from tests.test_platform import PATH

URL = PATH + "/transfer-templates"
RENT = {
    "name": "  Rent  ",
    "source_account_id": str(ALICE),
    "destination_account_id": str(BOB),
    "amount_vnd": 9007199254740991,
    "memo": "  Monthly rent ",
}


def test_create_list_and_delete_are_owner_scoped(client, headers, db):
    created = client.post(URL, headers=headers, json=RENT)
    assert created.status_code == 201
    body = created.json()
    assert (body["name"], body["memo"], body["amount_vnd"]) == ("Rent", "Monthly rent", 2**53 - 1)
    assert (
        client.post(URL, headers=headers, json={**RENT, "name": "RENT"}).json()["error"]["code"]
        == "TEMPLATE_EXISTS"
    )
    bob = auth(client, "bob@example.test")
    assert client.get(URL, headers=bob).json() == []
    assert client.delete(f"{URL}/{body['id']}", headers=bob).status_code == 404
    assert [row["name"] for row in client.get(URL, headers=headers).json()] == ["Rent"]
    # A template never moves money on its own.
    assert db.scalar(select(func.count()).select_from(Transfer)) == 0
    assert client.delete(f"{URL}/{body['id']}", headers=headers).status_code == 204
    assert client.delete(f"{URL}/{body['id']}", headers=headers).status_code == 404
    actions = db.scalars(
        select(AuditEvent.action).where(AuditEvent.target_type == "template")
    ).all()
    assert sorted(actions) == ["TEMPLATE_CREATED", "TEMPLATE_DELETED"]


def test_rejects_foreign_source_unknown_destination_and_bad_input(client, headers):
    cases = [
        ({"source_account_id": str(BOB), "destination_account_id": str(ALICE)}, 404),
        ({"destination_account_id": str(uuid.uuid4())}, 404),
        ({"destination_account_id": str(ALICE)}, 422),
        ({"amount_vnd": 0}, 422),
        ({"amount_vnd": "5"}, 422),
        ({"name": "   "}, 422),
        ({"name": "x" * 51}, 422),
        ({"user_id": str(uuid.uuid4())}, 422),
    ]
    for change, status in cases:
        assert client.post(URL, headers=headers, json={**RENT, **change}).status_code == status, (
            change
        )
    staff = auth(client, "operator@example.test")
    assert client.get(URL, headers=staff).status_code == 403


def test_template_limit(client, headers, monkeypatch):
    monkeypatch.setattr(templates_api, "MAX_TEMPLATES", 2)
    for name in ("A", "B"):
        assert client.post(URL, headers=headers, json={**RENT, "name": name}).status_code == 201
    third = client.post(URL, headers=headers, json={**RENT, "name": "C"})
    assert (third.status_code, third.json()["error"]["code"]) == (409, "TEMPLATE_LIMIT")
