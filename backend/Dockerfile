FROM python:3.12-slim AS runtime
WORKDIR /app
COPY pyproject.toml ./
COPY app ./app
# Build leftovers from installing the package in place.
RUN pip install --no-cache-dir . && rm -rf build banking_api.egg-info && useradd --create-home banking
COPY alembic.ini ./
COPY migrations ./migrations
USER banking
EXPOSE 8000
CMD ["sh", "-c", "alembic upgrade head && python -m app.roles && python -m app.seed && uvicorn app.main:app --host 0.0.0.0 --port 8000"]

# Test and lint tools plus the test suite; used by `make test-backend` and `make lint` only.
FROM runtime AS dev
USER root
RUN pip install --no-cache-dir '.[dev]'
COPY tests ./tests
USER banking

# The services run this: dependencies, app and migrations, no test tools or tests.
FROM runtime
