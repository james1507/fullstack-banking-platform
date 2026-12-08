"""Owner-scoped categories and per-user transfer annotations; transfer facts stay immutable."""

from alembic import op

revision = "006"
down_revision = "005"


def upgrade():
    op.execute("""
    CREATE TABLE categories (
      id UUID PRIMARY KEY, user_id UUID NOT NULL REFERENCES users(id),
      name VARCHAR(50) NOT NULL CHECK (length(trim(name)) > 0),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX uq_category_owner_name ON categories(user_id, lower(name));
    CREATE TABLE transfer_annotations (
      user_id UUID NOT NULL REFERENCES users(id),
      transfer_id UUID NOT NULL REFERENCES transfers(id),
      category_id UUID NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, transfer_id)
    );
    CREATE INDEX ix_transfer_annotations_category ON transfer_annotations(category_id);
    """)


def downgrade():
    raise RuntimeError("Annotation history must be preserved; use a forward fix.")
