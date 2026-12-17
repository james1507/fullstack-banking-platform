"""Development-only incident simulation: one row per active simulated fault."""

from alembic import op

revision = "014"
down_revision = "013"


def upgrade():
    op.execute("""
    CREATE TABLE simulated_incidents (
      kind VARCHAR(40) PRIMARY KEY CHECK (kind IN ('NOTIFICATION_DELIVERY')),
      started_by UUID NOT NULL REFERENCES users(id),
      started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      active_until TIMESTAMPTZ NOT NULL CHECK (active_until > started_at)
    );
    """)


def downgrade():
    op.execute("DROP TABLE simulated_incidents")
