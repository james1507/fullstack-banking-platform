"""The API's database role can read and write rows but cannot weaken the ledger's guarantees."""

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.exc import ProgrammingError

from app.config import settings
from app.db import engine
from app.roles import ensure_app_login

ALLOWED = [
    "SELECT count(*) FROM accounts",
    "SELECT version_num FROM alembic_version",
    "UPDATE accounts SET balance_vnd = balance_vnd WHERE false",
]
DENIED = [
    "ALTER TABLE ledger_entries DISABLE TRIGGER ALL",
    "DROP TRIGGER immutable_transfers ON transfers",
    "TRUNCATE audit_events",
    "UPDATE alembic_version SET version_num = version_num",
    "CREATE TABLE sneaky (id int)",
]


def run_as_app(statement):
    with engine.connect() as conn, conn.begin():
        conn.execute(text("SET LOCAL ROLE moneta_app"))
        conn.execute(text(statement))


@pytest.mark.parametrize("statement", ALLOWED)
def test_app_role_reads_and_writes_rows(statement):
    run_as_app(statement)


@pytest.mark.parametrize("statement", DENIED)
def test_app_role_cannot_change_schema_triggers_or_version(statement):
    with pytest.raises(ProgrammingError, match="permission denied|must be owner"):
        run_as_app(statement)


def test_login_is_created_once_then_kept_in_sync(monkeypatch):
    owner = engine.url
    login = owner.set(username="moneta_role_test", password="role-test-only-1")
    monkeypatch.setattr(settings(), "migration_database_url", owner.render_as_string(False))
    monkeypatch.setattr(settings(), "database_url", login.render_as_string(False))
    try:
        ensure_app_login()
        ensure_app_login()  # second start: ALTER, not a duplicate CREATE
        app = create_engine(login)
        with app.connect() as conn:
            assert conn.scalar(text("SELECT pg_has_role('moneta_app', 'MEMBER')"))
            assert conn.scalar(text("SELECT count(*) FROM users")) > 0
            with pytest.raises(ProgrammingError, match="must be owner"):
                conn.execute(text("ALTER TABLE ledger_entries DISABLE TRIGGER ALL"))
        app.dispose()
    finally:
        with engine.begin() as conn:
            conn.execute(text("DROP ROLE IF EXISTS moneta_role_test"))
