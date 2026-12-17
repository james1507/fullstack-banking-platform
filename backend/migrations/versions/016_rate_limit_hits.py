"""Rate-limit hits shared by every API process (previously counted in process memory)."""

from alembic import op

revision = "016"
down_revision = "015"


def upgrade():
    # No primary key: rows are short-lived counters, deleted after a minute.
    op.execute("""
    CREATE TABLE rate_limit_hits (
      key VARCHAR(100) NOT NULL,
      at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX ix_rate_limit_hits_key_at ON rate_limit_hits (key, at);
    CREATE INDEX ix_rate_limit_hits_at ON rate_limit_hits (at);
    """)


def downgrade():
    op.execute("DROP TABLE rate_limit_hits")
