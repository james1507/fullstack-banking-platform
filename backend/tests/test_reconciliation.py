import uuid

from sqlalchemy import select, text

from app.models import AuditEvent
from app.seed import ALICE, BOB
from tests.conftest import auth
from tests.test_platform import PATH, send

URL = PATH + "/ops/reconciliation"


def run(client, who="operator@example.test"):
    response = client.get(URL, headers=auth(client, who))
    assert response.status_code == 200
    return response.json()


def test_clean_ledger_reconciles_for_operations_and_auditors(client, headers):
    for n in range(3):
        assert send(client, headers, f"recon-clean-{n:04d}").status_code == 201
    for who in ("operator@example.test", "auditor@example.test"):
        report = run(client, who)
        assert report["ok"] is True and report["conserved"] is True
        assert (report["mismatch_count"], report["unbalanced_transfers"]) == (0, [])
        assert report["transfer_count"] == 3
        assert report["total_balance_vnd"] == report["total_opening_vnd"]
    assert client.get(URL, headers=headers).status_code == 403
    assert client.get(URL).status_code == 401


def test_direct_balance_edit_is_reported_with_exact_difference(client, headers, db):
    assert send(client, headers, "recon-drift-0001").status_code == 201
    db.execute(
        text("UPDATE accounts SET balance_vnd = balance_vnd + 7 WHERE id = :id"), {"id": BOB}
    )
    db.commit()
    report = run(client)
    assert (report["ok"], report["conserved"], report["mismatch_count"]) == (False, False, 1)
    row = report["mismatches"][0]
    assert row["account_id"] == str(BOB) and row["difference_vnd"] == "7"
    assert int(row["balance_vnd"]) - int(row["expected_vnd"]) == 7
    assert report["unbalanced_transfers"] == []
    audit = db.scalar(select(AuditEvent).where(AuditEvent.action == "RECONCILIATION_RUN"))
    assert audit.safe_metadata == {"ok": False, "mismatches": 1, "unbalanced": 0}


def test_one_legged_transfer_is_reported(client, headers, db):
    assert send(client, headers, "recon-legs-0001").status_code == 201
    # Simulate legacy/corrupt data: bypass the deferred pair check and post only the debit.
    db.execute(text("ALTER TABLE transfers DISABLE TRIGGER balanced_transfer"))
    broken = uuid.uuid4()
    db.execute(
        text("""INSERT INTO transfers (id,reference,initiated_by_user_id,source_account_id,
        destination_account_id,amount_vnd,status)
        SELECT :id,'RECON-BROKEN',initiated_by_user_id,:a,:b,500,'SUCCEEDED' FROM transfers LIMIT 1"""),
        {"id": broken, "a": ALICE, "b": BOB},
    )
    db.execute(
        text("""INSERT INTO ledger_entries (id,transfer_id,account_id,direction,amount_vnd)
        VALUES (:id,:t,:a,'DEBIT',500)"""),
        {"id": uuid.uuid4(), "t": broken, "a": ALICE},
    )
    db.execute(text("ALTER TABLE transfers ENABLE TRIGGER balanced_transfer"))
    db.commit()
    report = run(client)
    # Balances still sum to openings; the ledger is what is wrong.
    assert (report["ok"], report["conserved"]) == (False, True)
    assert report["unbalanced_transfers"] == [
        {"transfer_id": str(broken), "reference": "RECON-BROKEN", "entry_count": 1}
    ]
    [row] = report["mismatches"]
    assert (row["account_id"], row["difference_vnd"]) == (str(ALICE), "500")
