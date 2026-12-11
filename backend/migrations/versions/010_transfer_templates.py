"""Saved transfer templates; they only prefill a transfer, never move money themselves."""

from alembic import op

revision = "010"
down_revision = "009"


def upgrade():
    op.execute("""
    CREATE TABLE transfer_templates (
      id UUID PRIMARY KEY,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name VARCHAR(50) NOT NULL,
      source_account_id UUID NOT NULL REFERENCES accounts(id),
      destination_account_id UUID NOT NULL REFERENCES accounts(id),
      amount_vnd BIGINT NOT NULL CHECK (amount_vnd BETWEEN 1 AND 9007199254740991),
      memo VARCHAR(200),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      CHECK (source_account_id <> destination_account_id)
    );
    CREATE UNIQUE INDEX ux_template_name ON transfer_templates (user_id, lower(name));
    """)


def downgrade():
    op.execute("DROP TABLE transfer_templates")
