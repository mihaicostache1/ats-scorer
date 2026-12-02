#!/bin/sh
# The official Postgres entry point sources non-executable init scripts with the owner login.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  --set=app_password="$POSTGRES_APP_PASSWORD" <<'SQL'
SELECT format('CREATE ROLE ats_app LOGIN PASSWORD %L', :'app_password')
\gexec
SQL
