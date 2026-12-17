"""Least-privilege role for the API and worker.

The app reads and writes rows but owns nothing, so it cannot alter or disable the
immutability triggers, truncate tables, create objects or move the schema version.
"""

from alembic import op

revision = "015"
down_revision = "014"


def upgrade():
    # Roles are cluster-wide; another database (e.g. the test one) may have created it.
    op.execute("""
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'moneta_app') THEN
        CREATE ROLE moneta_app NOLOGIN;
      END IF;
    END $$;
    """)
    op.execute("GRANT USAGE ON SCHEMA public TO moneta_app")
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO moneta_app")
    op.execute("GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO moneta_app")
    # Readiness reads the schema version; only migrations may change it.
    op.execute("REVOKE INSERT, UPDATE, DELETE ON alembic_version FROM moneta_app")
    # Tables created by later migrations (run as this owner) get the same grants.
    op.execute(
        "ALTER DEFAULT PRIVILEGES IN SCHEMA public "
        "GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO moneta_app"
    )
    op.execute(
        "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO moneta_app"
    )


def downgrade():
    op.execute(
        "ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE USAGE, SELECT ON SEQUENCES FROM moneta_app"
    )
    op.execute(
        "ALTER DEFAULT PRIVILEGES IN SCHEMA public "
        "REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM moneta_app"
    )
    op.execute("REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM moneta_app")
    op.execute("REVOKE ALL ON ALL TABLES IN SCHEMA public FROM moneta_app")
    op.execute("REVOKE USAGE ON SCHEMA public FROM moneta_app")
