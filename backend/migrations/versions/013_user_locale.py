"""Interface language is one of the supported locales."""

from alembic import op

revision = "013"
down_revision = "012"


def upgrade():
    # Existing rows hold the column default 'en'; anything else is normalised first.
    op.execute("UPDATE users SET locale = 'en' WHERE locale NOT IN ('en', 'vi')")
    op.execute("ALTER TABLE users ADD CONSTRAINT users_locale_check CHECK (locale IN ('en', 'vi'))")


def downgrade():
    op.execute("ALTER TABLE users DROP CONSTRAINT users_locale_check")
