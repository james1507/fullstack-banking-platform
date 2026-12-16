import uuid
from datetime import datetime

from app import worker
from tests.conftest import auth
from tests.test_platform import PATH
from tests.test_scheduling import detail, schedule

URL = PATH + "/scheduled-transfers"


def test_schedule_list_pages_by_keyset_and_filters_status(client, headers):
    rows = [schedule(client, headers, memo=f"plan {n}") for n in range(5)]
    paused = rows[1]
    action = {"version": 1, "confirmed": True}
    assert (
        client.post(f"{URL}/{paused['id']}/pause", headers=headers, json=action).status_code == 200
    )

    everything = client.get(URL, headers=headers).json()
    assert [r["id"] for r in everything] == [r["id"] for r in reversed(rows)]
    seen, cursor = [], ""
    while True:
        page = client.get(f"{URL}?limit=2{cursor}", headers=headers).json()
        seen += [r["id"] for r in page]
        if len(page) < 2:
            break
        cursor = f"&before={page[-1]['id']}"
    assert seen == [r["id"] for r in everything]

    active = client.get(URL + "?status=ACTIVE", headers=headers).json()
    assert len(active) == 4 and paused["id"] not in {r["id"] for r in active}
    assert client.get(URL + "?status=DONE", headers=headers).status_code == 422
    assert client.get(f"{URL}?before={uuid.uuid4()}", headers=headers).status_code == 400
    # Another customer's schedule id is not a usable cursor.
    bob = auth(client, "bob@example.test")
    assert client.get(f"{URL}?before={rows[0]['id']}", headers=bob).status_code == 400


def test_occurrence_history_pages(client, headers):
    row = schedule(client, headers, recurrence="WEEKLY", max_runs=3)
    current = row
    while current["next_run_at"]:
        worker.tick(datetime.fromisoformat(current["next_run_at"]))
        while worker.tick(datetime.fromisoformat(current["next_run_at"])):
            pass
        current = detail(client, headers, row)["schedule"]
    history = detail(client, headers, row)["occurrences"]
    assert len(history) == 3
    first = client.get(f"{URL}/{row['id']}?limit=2", headers=headers).json()["occurrences"]
    rest = client.get(
        f"{URL}/{row['id']}?limit=2&before={first[-1]['id']}", headers=headers
    ).json()["occurrences"]
    assert [o["id"] for o in first + rest] == [o["id"] for o in history]
    other = schedule(client, headers)
    foreign = client.get(f"{URL}/{other['id']}?before={history[0]['id']}", headers=headers)
    assert foreign.status_code == 400
