import uuid

from app.seed import ALICE
from tests.conftest import auth
from tests.test_platform import PATH, send

URL = PATH + "/audit/events"


def test_filters_combine_with_the_keyset_cursor(client, headers):
    for n in range(3):
        assert send(client, headers, f"audit-page-{n:04d}").status_code == 201
    ops = auth(client, "operator@example.test")
    freeze = f"{PATH}/ops/accounts/{ALICE}"
    client.post(freeze + "/freeze", headers=ops, json={"reason": "TEST_INCIDENT"})
    client.post(freeze + "/unfreeze", headers=ops, json={"reason": "TEST_INCIDENT"})
    auditor = auth(client, "auditor@example.test")

    posted = client.get(URL + "?action=TRANSFER_POSTED", headers=auditor).json()
    assert len(posted) == 3 and {e["action"] for e in posted} == {"TRANSFER_POSTED"}
    first = client.get(URL + "?action=TRANSFER_POSTED&limit=2", headers=auditor).json()
    rest = client.get(
        f"{URL}?action=TRANSFER_POSTED&limit=2&before={first[-1]['id']}", headers=auditor
    ).json()
    assert [e["id"] for e in first + rest] == [e["id"] for e in posted]

    account = client.get(f"{URL}?target_id={ALICE}", headers=auditor).json()
    assert [e["action"] for e in account] == ["ACCOUNT_UNFROZEN", "ACCOUNT_FROZEN"]
    assert client.get(f"{URL}?target_id={uuid.uuid4()}", headers=auditor).json() == []
    for bad in ("action=drop%20table", "action=" + "A" * 51, "target_id=nope"):
        assert client.get(f"{URL}?{bad}", headers=auditor).status_code == 422, bad
