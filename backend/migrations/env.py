from alembic import context
from sqlalchemy import create_engine

from app.config import settings


def run(connection):
    context.configure(connection=connection)
    with context.begin_transaction():
        context.run_migrations()


if connection := context.config.attributes.get("connection"):
    run(connection)
else:
    # Migrations need the schema owner; the app's own role cannot create or alter objects.
    engine = create_engine(settings().migration_database_url or settings().database_url)
    with engine.connect() as connection:
        run(connection)
