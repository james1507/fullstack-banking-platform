import uuid

from app import goals_api
from app.seed import ALICE, BOB
from tests.conftest import auth
from tests.test_accounts import opened
from tests.test_platform import BODY, PATH, send

URL = PATH + "/savings-goals"


def test_progress_follows_the_account_balance(client, headers):
    savings = opened(client, headers)
    goal = {"account_id": savings["id"], "name": " Trip ", "target_vnd": 300000}
    created = client.post(URL, headers=headers, json={**goal, "target_date": "2027-06-30"})
    assert created.status_code == 201
    body = created.json()
    assert (body["name"], body["balance_vnd"], body["reached"]) == ("Trip", 0, False)
    assert body["target_date"] == "2027-06-30"
    move = {**BODY, "destination_account_id": savings["id"], "amount_vnd": 300000}
    assert send(client, headers, "goal-topup-0001", move).status_code == 201
    [row] = client.get(URL, headers=headers).json()
    assert (row["balance_vnd"], row["reached"], row["account_status"]) == (300000, True, "ACTIVE")
    # One goal per account, so two goals can never count the same money.
    again = client.post(URL, headers=headers, json={**goal, "name": "Other"})
    assert (again.status_code, again.json()["error"]["code"]) == (409, "GOAL_EXISTS")


def test_goals_are_owner_scoped_and_validated(client, headers):
    bob = auth(client, "bob@example.test")
    assert (
        client.post(
            URL, headers=headers, json={"account_id": str(BOB), "name": "x", "target_vnd": 1}
        ).status_code
        == 404
    )
    mine = client.post(
        URL, headers=headers, json={"account_id": str(ALICE), "name": "Main", "target_vnd": 1}
    ).json()
    assert client.get(URL, headers=bob).json() == []
    assert client.delete(f"{URL}/{mine['id']}", headers=bob).status_code == 404
    for bad in (
        {"target_vnd": 0},
        {"target_vnd": 2**53},
        {"target_vnd": "5"},
        {"name": ""},
        {"target_date": "soon"},
        {"user_id": str(uuid.uuid4())},
    ):
        body = {"account_id": str(ALICE), "name": "x", "target_vnd": 1, **bad}
        assert client.post(URL, headers=headers, json=body).status_code == 422, bad
    assert client.get(URL, headers=auth(client, "operator@example.test")).status_code == 403
    assert client.delete(f"{URL}/{mine['id']}", headers=headers).status_code == 204
    assert client.get(URL, headers=headers).json() == []


def test_closed_account_and_limit(client, headers, monkeypatch):
    closed = opened(client, headers)
    assert (
        client.post(
            f"{PATH}/accounts/{closed['id']}/close", headers=headers, json={"confirmed": True}
        ).status_code
        == 200
    )
    body = {"account_id": closed["id"], "name": "Old", "target_vnd": 1}
    assert client.post(URL, headers=headers, json=body).status_code == 404
    monkeypatch.setattr(goals_api, "MAX_GOALS", 1)
    first = {"account_id": str(ALICE), "name": "A", "target_vnd": 1}
    assert client.post(URL, headers=headers, json=first).status_code == 201
    second = {"account_id": opened(client, headers)["id"], "name": "B", "target_vnd": 1}
    assert client.post(URL, headers=headers, json=second).json()["error"]["code"] == "GOAL_LIMIT"
