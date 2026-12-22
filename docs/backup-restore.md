# PostgreSQL backup and recovery (B-35)

Use this procedure for every recovery, including migration rollback and managed
snapshots. It depends on B-21's deletion receipts and file cleanup worker.
Keep the restored environment offline until replay and file checks pass.

## Backup expiry

For self-managed deployments, take one encrypted backup daily and expire each
dump and matching CV snapshot **30 days after creation**. Apply the same deadline
to manual pre-migration copies, replicas and object versions. Configure the
storage lifecycle rule and daily schedule separately. The script creates a
private archive on disk and does not encrypt, schedule or prune it. Use encrypted
storage, restrict access to recovery operators and verify expiry with a daily
inventory. Destroy scratch databases, CV copies and temporary files after the
drill, including failed attempts. Record the date, revision, result and counts
without candidate data.

Provider snapshot, point-in-time recovery and log windows depend on the plan.
Verify and record them before deployment and use the actual longest recovery
window in the candidate notice. Keep the independent ledger throughout the life
of the deployment and until the last recoverable copy expires. Delete it on
decommissioning after that check. Never roll it back with a database or CV store.

## Prepare the ledger and take a dump

Run from `api/` with the backend virtual environment active and PostgreSQL 17
client tools on PATH. Use a protected libpq service or PGHOST, PGPORT, PGUSER
and a private password file for the database owner. The commands below use
libpq settings independently of DATABASE_URL. Set DELETION_LEDGER_DIR for the
API, worker and operator to the **same durable directory**. Give each environment
its own ledger. Compose mounts the shared `ledger` volume at
`/app/api/deletion-ledger`. Mount that volume in the operator environment too.
Standalone processes default to `deletion-ledger` under their working directory.
Ephemeral disks and separate per-process directories are unsuitable.

```bash
export PGDATABASE=ats
export DELETION_LEDGER_DIR=/app/api/deletion-ledger
python -m scripts.backup seed
archive="/encrypted/backups/ats-$(date -u +%Y%m%dT%H%M%SZ).dump"
python -m scripts.backup dump "$archive"
```

Seed once from the authoritative live database at rollout to cover existing
receipts. Each dump also backfills missing markers. Never seed from a restored
copy. Replicate ledger changes independently off-host, including hidden files,
and verify freshness and integrity before recovery. A stale copy can miss every
deletion since the dump. If continuity cannot be established, block cutover.

The API and retention worker stage an empty `<candidate UUID>.pending` file
before commit and rename it to the UUID after commit. The directory also has an
empty `.initialized` marker. No names, contact details or storage keys are copied.
Treat UUIDs as sensitive. If a commit is interrupted, pause writers and reconcile
pending markers against the authoritative live B-21 receipts. Rename a confirmed
deletion to its UUID or remove a confirmed rollback. Escalate uncertain outcomes
before proceeding. An invalid, missing or unresolved ledger blocks replay.

The dump contains PostgreSQL data only. Pause writes for a coordinated private
CV snapshot. Record the deployed commit, Alembic revision, counts and archive
checksum separately. Check the checksum and trust the source before restore.

## Restore drill and cutover

1. Isolate a PostgreSQL 17 cluster with pgvector, the expected roles including
   `ats_app`, and an owner with CREATEDB. Use the matching application release.
   Point libpq at this cluster, use the latest independent ledger and keep API,
   Redis, workers and CV storage disconnected from production. Pause source
   writes for final recovery.
2. Choose a fresh name. The script creates the database from template0, runs
   pg_restore in one transaction, then replays B-21 in a second transaction.
   Existing targets are refused. On any failure quarantine the database and
   investigate before retrying with a fresh name.

   ```bash
   export PGDATABASE=postgres
   target=ats_scratch_drill
   python -m scripts.backup restore "$archive" "$target"
   python -m scripts.backup replay "$target"
   ```

   For a managed snapshot, restore into an isolated `ats_scratch_*` database
   and run the same replay command. Replay resolves tenant IDs from restored
   candidates, redacts consent, cascades dependent records, appends audit events
   and queues CV cleanup. It checks for remaining matches. A second run with
   unchanged inputs must report zero erasures.
3. Check [revision and role grants](migration-runbook.md#verify-the-database)
   and reconcile counts with the snapshot minus replayed deletions. Restore
   only referenced CV files into isolated storage. Reconcile orphaned files,
   including uploads made after the database snapshot. Run B-21 cleanup against
   that store only. Require zero rows from
   `SELECT count(*) FROM candidate_deletions WHERE status <> 'completed'`
   and verify surviving CV references before opening traffic. Use fresh queues.
4. Repeat replay with the latest ledger after all writers stop and recheck
   cleanup. Switch connections only after sign-off. For a drill, destroy the
   disposable database with `dropdb "$target"` after verifying host and name.

Run `pytest -q tests/test_backup.py` against disposable PostgreSQL with CREATEDB
to exercise a real migrated source, pg_dump, scratch restore, a deletion made
after backup, and repeat replay. The test removes its own databases.
