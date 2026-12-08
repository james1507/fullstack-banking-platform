"""Session labels, notification opt-outs and suppressed outbox delivery."""

from alembic import op

revision = "008"
down_revision = "007"


def upgrade():
    op.execute("""
    ALTER TABLE refresh_sessions ADD COLUMN user_agent VARCHAR(200);
    ALTER TABLE users ADD COLUMN muted_notification_kinds VARCHAR(30)[] NOT NULL DEFAULT '{}';
    ALTER TABLE outbox_events DROP CONSTRAINT outbox_events_state_check;
    ALTER TABLE outbox_events ADD CONSTRAINT outbox_events_state_check
      CHECK (state IN ('PENDING','CLAIMED','DELIVERED','RETRYABLE','DEAD_LETTER','SUPPRESSED'));
    """)


def downgrade():
    raise RuntimeError("Suppressed delivery history must be preserved; use a forward fix.")
