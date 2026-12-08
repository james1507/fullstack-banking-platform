"""Worker liveness for the operations view."""

from alembic import op

revision = "009"
down_revision = "008"


def upgrade():
    op.execute("""
    CREATE TABLE worker_heartbeats (
      worker_id VARCHAR(100) PRIMARY KEY,
      started_at TIMESTAMPTZ NOT NULL, last_seen_at TIMESTAMPTZ NOT NULL,
      jobs_handled BIGINT NOT NULL DEFAULT 0 CHECK (jobs_handled >= 0)
    );
    """)


def downgrade():
    op.execute("DROP TABLE worker_heartbeats")
