-- Demo deploy (L-30): the same runtime login as api/scripts/init_app_role.sh, as SQL.
-- The Postgres entry point reads .sql files with psql instead of executing them, so this works
-- whatever file mode the checkout or the host's file sharing gives it.
\getenv app_password POSTGRES_APP_PASSWORD
SELECT format('CREATE ROLE ats_app LOGIN PASSWORD %L', :'app_password')
\gexec
