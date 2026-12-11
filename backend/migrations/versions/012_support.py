"""Customer support tickets with a staff/customer message thread."""

from alembic import op

revision = "012"
down_revision = "011"


def upgrade():
    op.execute("""
    CREATE TABLE support_tickets (
      id UUID PRIMARY KEY,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject VARCHAR(100) NOT NULL,
      category VARCHAR(10) NOT NULL CHECK (category IN ('TRANSFER', 'ACCOUNT', 'OTHER')),
      transfer_id UUID REFERENCES transfers(id),
      status VARCHAR(10) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ANSWERED', 'CLOSED')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX ix_support_tickets_user ON support_tickets (user_id, updated_at DESC);
    CREATE INDEX ix_support_tickets_status ON support_tickets (status, updated_at DESC);
    CREATE TABLE support_messages (
      id UUID PRIMARY KEY,
      ticket_id UUID NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
      author_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      from_staff BOOLEAN NOT NULL,
      body VARCHAR(2000) NOT NULL CHECK (length(btrim(body)) > 0),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX ix_support_messages_ticket ON support_messages (ticket_id, created_at);
    """)


def downgrade():
    op.execute("DROP TABLE support_messages, support_tickets")
