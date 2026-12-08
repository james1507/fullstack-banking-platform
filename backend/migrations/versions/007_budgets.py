"""Monthly category budgets and deduplicated threshold alerts (delivered via the outbox)."""

from alembic import op

revision = "007"
down_revision = "006"


def upgrade():
    op.execute("""
    CREATE TABLE budgets (
      id UUID PRIMARY KEY, user_id UUID NOT NULL REFERENCES users(id),
      category_id UUID NOT NULL UNIQUE REFERENCES categories(id) ON DELETE CASCADE,
      limit_vnd BIGINT NOT NULL CHECK (limit_vnd > 0 AND limit_vnd <= 9007199254740991),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE budget_alerts (
      id UUID PRIMARY KEY,
      budget_id UUID NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
      month CHAR(7) NOT NULL, threshold SMALLINT NOT NULL CHECK (threshold IN (80, 100)),
      spent_vnd BIGINT NOT NULL, limit_vnd BIGINT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (budget_id, month, threshold)
    );
    """)


def downgrade():
    raise RuntimeError("Budget alert history must be preserved; use a forward fix.")
