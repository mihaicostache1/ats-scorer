#!/bin/sh
# Start command for staging (see render.yaml): apply migrations, then serve the API.
set -e
: "${DATABASE_MIGRATION_URL:?Set the database owner connection string for Alembic}"
alembic upgrade head
unset DATABASE_MIGRATION_URL
exec uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8000}"
