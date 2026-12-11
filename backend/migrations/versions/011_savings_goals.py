"""Savings goals track an account's balance against a target; they never move money."""

from alembic import op

revision = "011"
down_revision = "010"


def upgrade():
    op.execute("""
    CREATE TABLE savings_goals (
      id UUID PRIMARY KEY,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      account_id UUID NOT NULL UNIQUE REFERENCES accounts(id),
      name VARCHAR(50) NOT NULL,
      target_vnd BIGINT NOT NULL CHECK (target_vnd BETWEEN 1 AND 9007199254740991),
      target_date DATE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX ix_savings_goals_user ON savings_goals (user_id);
    """)


def downgrade():
    op.execute("DROP TABLE savings_goals")
