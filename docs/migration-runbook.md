# PostgreSQL migration runbook

Alembic revisions in `api/alembic/versions/` define the deployed PostgreSQL 17 schema.
The current head is `022_cv_lookup_indexes`. The first revision enables `vector`, so the
server must have pgvector available to the database owner. The [ERD](erd.md) describes the
schema after `alembic upgrade head`.

## Connection roles

| Setting | Login | Used by |
| --- | --- | --- |
| `DATABASE_MIGRATION_URL` | Database owner with migration privileges | Alembic |
| `DATABASE_URL` | Restricted `ats_app` login | API, worker, and operational scripts |

Set both URLs before running Alembic. It falls back to `DATABASE_URL` when the migration
URL is absent. The API and worker reject a runtime login whose `session_user` is different
from `ats_app`. The runtime role can read and insert `audit_events`. Alembic owns the grants
and applies them across the relevant revisions. Keep connection strings in the deployment's
secret store.

Fresh Compose volumes create the runtime login in the database init scripts. On an existing
database, migration `017_append_only_audit` creates `ats_app` as `NOLOGIN` if it is absent.
Provision login and credentials in an owner `psql` session using `ALTER ROLE ats_app LOGIN;`
and `\password ats_app`. Use a login with no privileged role memberships.

## Prepare and apply

1. Use the same checkout and backend dependencies as the deployment. Compare `alembic
   current` with `alembic heads` and read every pending revision. Confirm the application
   and worker versions are compatible with staged rollouts. Schedule a maintenance window
   and stop API and worker writes for changes that require exclusive access or coordinated changes.
2. Take a database backup or confirm the managed backup and its restore point. Record the
   deployed commit and revision. For installations with local CV storage, coordinate the
   database snapshot with a protected snapshot of that storage. Rehearse restore and upgrade
   against a disposable database before a hosted rollout.

   For a self-managed database, set `MIGRATION_PSQL_URL` to the owner libpq connection URL
   (`postgresql://`) and choose a protected path for `MIGRATION_BACKUP_FILE`.

   ```bash
   umask 077
   pg_dump --format=custom --dbname="$MIGRATION_PSQL_URL" --file="$MIGRATION_BACKUP_FILE"
   pg_restore --list "$MIGRATION_BACKUP_FILE"
   ```

3. Check and apply revisions from `api/`, with the virtual environment active and both
   database URLs set.

   ```bash
   alembic heads
   alembic current
   alembic history --indicate-current
   alembic upgrade head
   alembic current
   ```

4. Confirm `current` reports the expected head. A new database starts with an empty
   `current`. For branches with multiple heads, inspect the pending branches and the intended
   merge revision before deploying. Avoid selecting a branch by its numeric filename prefix.
5. Start the API and worker with the restricted runtime URL. Check `GET /health` and
   `arq --check app.worker.WorkerSettings` against the deployment Redis. Run a read and a
   write in a test workspace, and verify an uploaded PDF reaches a terminal processing
   status. Check worker logs for extraction, scoring, or purge failures.

### Deployment entry points

- **Local Compose.** Start `postgres` and `redis`, then run Alembic with the owner URL. Start
  the API and worker after the migration completes. The local Compose API command does not apply
  migrations automatically. [Local setup](../README.md)
- **Render staging.** `api/start-staging.sh` applies `alembic upgrade head` using the owner URL,
  then starts Uvicorn with the runtime URL. Watch the deploy log for the migration result.
  [Staging deployment](staging-deploy.md)
- **Demo VM.** The API runs the same startup script. The Compose worker waits for the API
  health check. Coordinate write downtime and backups before deploying an incompatible
  schema change. [Demo deployment](demo-deploy.md)

### Verify the database

Use the owner connection in `psql` for the revision and extension checks. Run the final
query with the `ats_app` connection to verify runtime access.

```sql
SELECT version_num FROM alembic_version;
SELECT extversion FROM pg_extension WHERE extname = 'vector';

SELECT session_user,
       has_table_privilege(session_user, 'audit_events', 'SELECT') AS can_read_audit,
       has_table_privilege(session_user, 'audit_events', 'INSERT') AS can_append_audit,
       has_table_privilege(session_user, 'audit_events', 'UPDATE') AS can_update_audit,
       has_table_privilege(session_user, 'audit_events', 'DELETE') AS can_delete_audit;
```

The runtime query should return `ats_app`, `true`, `true`, `false`, `false`.

## Recover from a failed migration

1. Stop the new rollout and keep writes paused if data or runtime versions may be
   incompatible. Save the migration error and check `alembic current` before deciding
   whether to retry. PostgreSQL transactional DDL normally rolls back a failed revision.
   Inspect any revision that uses explicit commits or autocommit before retrying.
2. Fix the underlying issue and rerun the documented upgrade. For a `009_global_user_email`
   conflict, resolve the duplicate case-insensitive user identities with the workspace owners.
   That revision leaves conflicting accounts in place. If a downgrade through
   `010_candidate_duplicate_warnings` would reintroduce a uniqueness constraint, check for
   duplicate candidate emails within each organization before downgrading.
3. Prefer a forward fix when a downgrade drops data. Use a downgrade only to a named revision
   whose `downgrade()` you have reviewed and tested with the old application version. For
   example, rehearse reversing the index-only head on a disposable database.

   ```bash
   alembic downgrade 021_scorer_models
   alembic current
   alembic upgrade head
   ```

4. If recovery requires a backup, restore it into an isolated database first. For a custom
   `pg_dump` archive, provision the expected roles and extension support on the target, then
   use `pg_restore --exit-on-error --dbname="$RESTORE_DATABASE_URL" "$MIGRATION_BACKUP_FILE"`.
   For a managed snapshot, follow the provider's recovery procedure to an isolated instance.
   Keep the restored database, Redis queue, and CV storage isolated from active traffic.
   Verify revision, role grants, record counts, and CV references before cutover.
5. Before reopening a restored environment, reconcile post-backup candidate erasures and
   pending file cleanup with the incident owner. The database backup predates those erasures,
   including their audit events and receipts. Check the restored CV store and confirm re-applied
   erasures before serving requests. [Candidate-deletion recovery caveat](candidate-deletion-test-plan.md)

Use `alembic stamp` only when the schema has already been independently verified to match
the target revision. Stamping changes the revision record without applying schema changes.
