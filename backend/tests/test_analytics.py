from concurrent.futures import ThreadPoolExecutor
from contextlib import suppress
from datetime import UTC, datetime, timedelta
from threading import Barrier, BrokenBarrierError
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient
from sqlalchemy import select, update

from app import analytics, worker
from app.main import app
from app.models import Account, BudgetAlert
from app.schemas import MAX_AMOUNT
from app.seed import ALICE, BOB
from tests.conftest import ORIGIN, auth
from tests.test_accounts import opened
from tests.test_platform import BODY, PATH, send

MONTH = datetime.now(ZoneInfo("Asia/Ho_Chi_Minh")).strftime("%Y-%m")


def monthly(client, headers, **params):
    response = client.get(
        PATH + "/analytics/monthly", headers=headers, params={"month": MONTH, **params}
    )
    assert response.status_code == 200, response.text
    return response.json()


def category(client, headers, name):
    response = client.post(PATH + "/categories", headers=headers, json={"name": name})
    assert response.status_code == 201, response.text
    return response.json()


def tag(client, headers, transfer_id, category_id):
    return client.put(
        f"{PATH}/transfers/{transfer_id}/category",
        headers=headers,
        json={"category_id": category_id},
    )


def test_perspectives_exclude_own_account_movement(client, headers):
    bob = auth(client, "bob@example.test")
    savings = opened(client, headers)["id"]
    send(
        client,
        headers,
        "m6-internal-01",
        {**BODY, "destination_account_id": savings, "amount_vnd": 100000},
    )
    rent = send(client, headers, "m6-spending-01").json()
    back = {
        **BODY,
        "source_account_id": str(BOB),
        "destination_account_id": str(ALICE),
        "amount_vnd": 40000,
    }
    assert send(client, bob, "m6-income-001", back).status_code == 201
    housing = category(client, headers, "Housing")
    assert tag(client, headers, rent["id"], housing["id"]).status_code == 200

    alice = monthly(client, headers)
    assert alice["spending_vnd"] == "150000"
    assert alice["income_vnd"] == "40000"
    assert alice["internal_vnd"] == "100000"
    assert alice["net_vnd"] == "-110000"
    assert alice["transfer_count"] == 3
    assert {
        (row["name"], row["spending_vnd"], row["income_vnd"]) for row in alice["categories"]
    } == {
        ("Housing", "150000", "0"),
        ("Uncategorized", "0", "40000"),
    }
    assert next(i for i in alice["items"] if i["id"] == rent["id"])["category_id"] == housing["id"]

    # Account perspective: a top-up from the user's own checking is still not income.
    own = monthly(client, headers, account_id=savings)
    assert (own["income_vnd"], own["internal_vnd"], own["transfer_count"]) == ("0", "100000", 1)

    # Recipient sees the same transfer from the other side, with independent annotations.
    mirror = monthly(client, bob)
    assert (mirror["income_vnd"], mirror["spending_vnd"], mirror["internal_vnd"]) == (
        "150000",
        "40000",
        "0",
    )
    assert all(row["category_id"] is None for row in mirror["categories"])


def test_category_owner_scope_and_lifecycle(client, headers):
    bob = auth(client, "bob@example.test")
    savings = opened(client, headers)["id"]
    internal = send(
        client,
        headers,
        "m6-internal-02",
        {**BODY, "destination_account_id": savings, "amount_vnd": 1},
    ).json()
    shared = send(client, headers, "m6-shared-0001").json()
    food = category(client, headers, "Food")
    url = f"{PATH}/categories/{food['id']}"

    assert (
        client.post(PATH + "/categories", headers=headers, json={"name": " food "}).status_code
        == 409
    )
    assert (
        client.post(
            PATH + "/categories", headers=headers, json={"name": "x", "user_id": str(BOB)}
        ).status_code
        == 422
    )
    assert client.get(PATH + "/categories", headers=bob).json() == []
    assert client.patch(url, headers=bob, json={"name": "Mine"}).status_code == 404
    assert client.delete(url, headers=bob).status_code == 404
    # Bob can see the shared transfer but not Alice's category, nor Alice's internal transfer.
    assert tag(client, bob, shared["id"], food["id"]).status_code == 404
    assert tag(client, bob, internal["id"], None).status_code == 404
    assert (
        client.get(
            PATH + "/analytics/monthly", headers=bob, params={"month": MONTH, "account_id": savings}
        ).status_code
        == 404
    )

    assert tag(client, headers, shared["id"], food["id"]).status_code == 200
    assert (
        client.patch(url, headers=headers, json={"name": "Groceries"}).json()["name"] == "Groceries"
    )
    assert monthly(client, headers)["categories"][0]["name"] == "Groceries"
    assert tag(client, headers, shared["id"], None).json()["category_id"] is None
    assert monthly(client, headers)["categories"][0]["name"] == "Uncategorized"
    assert tag(client, headers, shared["id"], food["id"]).status_code == 200
    assert client.delete(url, headers=headers).status_code == 204
    assert monthly(client, headers)["categories"][0]["category_id"] is None


def test_aggregates_stay_exact_beyond_safe_integer(client, headers, db):
    bob = auth(client, "bob@example.test")
    # Recipient balances are capped at MAX_AMOUNT too, so split across two of Bob's accounts.
    targets = [(str(BOB), MAX_AMOUNT - 3_000_000), (opened(client, bob)["id"], MAX_AMOUNT)]
    for index, (destination, amount) in enumerate(targets):
        db.execute(update(Account).where(Account.id == ALICE).values(balance_vnd=MAX_AMOUNT))
        db.commit()
        body = {**BODY, "destination_account_id": destination, "amount_vnd": amount}
        assert send(client, headers, f"m6-bigint-000{index}", body).status_code == 201
    expected = str(2 * MAX_AMOUNT - 3_000_000)
    assert int(expected) > 2**53
    assert monthly(client, headers)["spending_vnd"] == expected
    assert monthly(client, bob)["income_vnd"] == expected


def test_month_validation_and_empty_month(client, headers):
    for month in ("2026-13", "2026-1", "x"):
        response = client.get(PATH + "/analytics/monthly", headers=headers, params={"month": month})
        assert response.status_code == 422
    empty = monthly(client, headers, month="2020-02")
    assert (empty["spending_vnd"], empty["transfer_count"], empty["items"]) == ("0", 0, [])
    bad = client.get(
        PATH + "/analytics/monthly",
        headers=headers,
        params={"month": MONTH, "timezone": "Bad/Zone"},
    )
    assert bad.json()["error"]["code"] == "INVALID_TIMEZONE"


def budget(client, headers, category_id, limit):
    return client.put(
        f"{PATH}/categories/{category_id}/budget", headers=headers, json={"limit_vnd": limit}
    )


def alerts(db):
    db.expire_all()
    return sorted((row.threshold, row.spent_vnd) for row in db.scalars(select(BudgetAlert)))


def test_budget_thresholds_alert_once_and_reach_inbox(client, headers, db):
    housing = category(client, headers, "Housing")["id"]
    assert budget(client, headers, housing, 200000).status_code == 200
    savings = opened(client, headers)["id"]
    internal = send(
        client,
        headers,
        "m6-budget-int1",
        {**BODY, "destination_account_id": savings, "amount_vnd": 900000},
    ).json()
    tag(client, headers, internal["id"], housing)  # own-account movement never counts
    first = send(client, headers, "m6-budget-0001").json()
    tag(client, headers, first["id"], housing)
    assert alerts(db) == []
    second = send(client, headers, "m6-budget-0002", {**BODY, "amount_vnd": 10000}).json()
    tag(client, headers, second["id"], housing)
    tag(client, headers, second["id"], housing)  # re-tagging must not duplicate the alert
    assert alerts(db) == [(80, 160000)]
    third = send(client, headers, "m6-budget-0003", {**BODY, "amount_vnd": 50000}).json()
    tag(client, headers, third["id"], housing)
    assert alerts(db) == [(80, 160000), (100, 210000)]
    assert monthly(client, headers)["budgets"] == [
        {"category_id": housing, "name": "Housing", "limit_vnd": "200000", "spent_vnd": "210000"}
    ]

    while worker.tick(datetime.now(UTC) + timedelta(minutes=5)):
        pass
    inbox = client.get(PATH + "/notifications", headers=headers).json()["items"]
    budget_rows = [row for row in inbox if row["kind"] == "BUDGET_THRESHOLD"]
    assert {row["title"] for row in budget_rows} == {"Budget 80% used", "Budget exceeded"}
    assert any("210,000 of 200,000 VND" in row["body"] for row in budget_rows)
    bob_inbox = client.get(PATH + "/notifications", headers=auth(client, "bob@example.test"))
    assert all(row["kind"] != "BUDGET_THRESHOLD" for row in bob_inbox.json()["items"])


def test_budget_owner_scope_validation_and_lowering(client, headers, db):
    bob = auth(client, "bob@example.test")
    food = category(client, headers, "Food")["id"]
    assert budget(client, bob, food, 1000).status_code == 404
    assert client.delete(f"{PATH}/categories/{food}/budget", headers=bob).status_code == 404
    for limit in (0, -1, MAX_AMOUNT + 1):
        assert budget(client, headers, food, limit).status_code == 422
    tag(client, headers, send(client, headers, "m6-budget-lowr").json()["id"], food)
    assert alerts(db) == []
    # Lowering the limit below current spending alerts immediately.
    assert budget(client, headers, food, 100000).json()["limit_vnd"] == "100000"
    assert alerts(db) == [(80, 150000), (100, 150000)]
    assert client.delete(f"{PATH}/categories/{food}/budget", headers=headers).status_code == 204
    assert monthly(client, headers)["budgets"] == []


def test_concurrent_tagging_cannot_skip_a_threshold(client, headers, db, monkeypatch):
    rent = category(client, headers, "Rent")["id"]
    budget(client, headers, rent, 150000)
    ids = [
        send(client, headers, f"m6-race-000{i}", {**BODY, "amount_vnd": 100000}).json()["id"]
        for i in range(2)
    ]
    barrier = Barrier(2)
    original = analytics.category_spending

    def paused(*args):
        # Without the budget row lock both requests reach here before either commits,
        # each sees only its own 100,000 and no alert is raised.
        result = original(*args)
        with suppress(BrokenBarrierError):
            barrier.wait(timeout=1)
        return result

    monkeypatch.setattr(analytics, "category_spending", paused)

    def tag_one(transfer_id):
        with TestClient(app, headers=ORIGIN) as c:
            return tag(c, headers, transfer_id, rent).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert list(pool.map(tag_one, ids)) == [200, 200]
    assert alerts(db) == [(80, 200000), (100, 200000)]


def test_recent_months_cross_year():
    from datetime import date

    assert analytics.recent_months(date(2027, 2, 14), 4) == [
        "2026-11",
        "2026-12",
        "2027-01",
        "2027-02",
    ]
    assert analytics.recent_months(date(2026, 12, 1), 1) == ["2026-12"]


def test_trend_matches_monthly_and_zero_fills(client, headers):
    bob = auth(client, "bob@example.test")
    savings = opened(client, headers)["id"]
    internal = {**BODY, "destination_account_id": savings, "amount_vnd": 100000}
    assert send(client, headers, "trend-internal-1", internal).status_code == 201
    assert send(client, headers, "trend-spending-1").status_code == 201
    back = {
        **BODY,
        "source_account_id": str(BOB),
        "destination_account_id": str(ALICE),
        "amount_vnd": 40000,
    }
    assert send(client, bob, "trend-income-001", back).status_code == 201

    rows = client.get(PATH + "/analytics/trend", headers=headers).json()
    assert len(rows) == 6 and rows == sorted(rows, key=lambda r: r["month"])
    this_month = monthly(client, headers)
    assert rows[-1] == {
        "month": this_month["month"],
        "spending_vnd": this_month["spending_vnd"],
        "income_vnd": this_month["income_vnd"],
    }
    assert all(r["spending_vnd"] == r["income_vnd"] == "0" for r in rows[:-1])
    assert client.get(PATH + "/analytics/trend?months=13", headers=headers).status_code == 422
    mirror = client.get(PATH + "/analytics/trend?months=1", headers=bob).json()
    assert mirror == [{**rows[-1], "spending_vnd": "40000", "income_vnd": "150000"}]
