"""Creates or updates the API's login role from DATABASE_URL, as a member of moneta_app.

Runs with MIGRATION_DATABASE_URL (the schema owner) after migrations. Does nothing when
that is unset or names the same user as DATABASE_URL, e.g. CI or a single-role setup.
"""

from psycopg import sql
from sqlalchemy import create_engine, make_url

from app.config import settings


def ensure_app_login():
    owner_url = settings().migration_database_url
    app = make_url(settings().database_url)
    if not owner_url or make_url(owner_url).username == app.username:
        return
    engine = create_engine(owner_url)
    try:
        with engine.begin() as conn:
            raw = conn.connection.driver_connection
            exists = conn.exec_driver_sql(
                "SELECT 1 FROM pg_roles WHERE rolname = %s", (app.username,)
            ).scalar()
            # The password is set on every start, so a rotated one applies after a restart.
            verb = "ALTER" if exists else "CREATE"
            statements = (
                sql.SQL(verb + " ROLE {} LOGIN PASSWORD {}").format(
                    sql.Identifier(app.username), sql.Literal(app.password)
                ),
                sql.SQL("GRANT moneta_app TO {}").format(sql.Identifier(app.username)),
            )
            for statement in statements:
                conn.exec_driver_sql(statement.as_string(raw))
    finally:
        engine.dispose()


if __name__ == "__main__":
    ensure_app_login()
