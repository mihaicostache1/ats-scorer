"""Run from api/ with python -m scripts.backup and libpq PG* settings."""

import argparse
import os
import re
import subprocess
from pathlib import Path
from tempfile import NamedTemporaryFile

from psycopg import connect, sql
from sqlalchemy import URL, any_, create_engine, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from app.core.config import settings
from app.models import Candidate, CandidateDeletion
from app.services.candidate_deletion import request_candidate_deletion
from app.services.deletion_ledger import mark_initialized, read_ledger, record_deletion


def database(name: str) -> URL:
    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,63}", name):
        raise ValueError("Expected a simple database name")
    return URL.create("postgresql+psycopg", database=name)


def seed(source: str) -> None:
    """Backfill receipts from the authoritative live DB before the first backup."""
    directory = Path(settings.DELETION_LEDGER_DIR)
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    with Session(create_engine(database(source), poolclass=NullPool)) as db:
        with db.begin():
            for candidate_id in db.scalars(select(CandidateDeletion.candidate_id)):
                record_deletion(db, candidate_id)
    mark_initialized(directory)
    read_ledger(directory)


def dump(source: str, archive: Path) -> None:
    seed(source)
    with NamedTemporaryFile(dir=archive.parent) as temp:
        # Fixed client commands with separate arguments, no shell or credentials in argv.
        subprocess.run(  # nosec B603 B607
            ["pg_dump", "--format=custom", "--dbname", source], stdout=temp, check=True
        )
        os.fsync(temp.fileno())
        temp.seek(0)
        subprocess.run(  # nosec B603 B607
            ["pg_restore", "--list"], stdin=temp, stdout=subprocess.DEVNULL, check=True
        )
        os.link(temp.name, archive)  # Atomic publication, never overwrite a backup.


def scratch_database(name: str) -> URL:
    if not name.startswith("ats_scratch_"):
        raise ValueError("Use an isolated ats_scratch_* database")
    return database(name)


def replay(target: str) -> int:
    ids = read_ledger(Path(settings.DELETION_LEDGER_DIR))
    with Session(create_engine(scratch_database(target), poolclass=NullPool)) as db, db.begin():
        if not ids.issuperset(db.scalars(select(CandidateDeletion.candidate_id))):
            raise ValueError("Ledger is missing deletions already present in the restore")
        matches = db.execute(
            select(Candidate.org_id, Candidate.id).where(Candidate.id == any_(list(ids)))
        ).all()
        for org_id, candidate_id in matches:
            request_candidate_deletion(db, org_id, candidate_id, actor_id=None)
        if db.scalar(select(Candidate.id).where(Candidate.id == any_(list(ids))).limit(1)):
            raise RuntimeError("Deleted candidates remain in restored database")
        return len(matches)


def restore(maintenance: str, target: str, archive: Path) -> int:
    scratch_database(target)
    read_ledger(Path(settings.DELETION_LEDGER_DIR))
    with connect(dbname=maintenance, autocommit=True) as conn:
        conn.execute(
            sql.SQL("CREATE DATABASE {} TEMPLATE template0").format(sql.Identifier(target))
        )
    with archive.open("rb") as stream:
        # Restore only to the database created above. No --clean or --create.
        subprocess.run(  # nosec B603 B607
            ["pg_restore", "--single-transaction", "--no-owner", "--dbname", target],
            stdin=stream,
            check=True,
        )
    return replay(target)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("seed")
    commands.add_parser("dump").add_argument("archive", type=Path)
    recovery = commands.add_parser("restore")
    recovery.add_argument("archive", type=Path)
    recovery.add_argument("target")
    commands.add_parser("replay").add_argument("target")
    args = parser.parse_args()
    if not os.environ.get("DELETION_LEDGER_DIR"):
        parser.error("Set DELETION_LEDGER_DIR to the shared, persistent ledger")
    if args.command == "seed":
        seed(os.environ["PGDATABASE"])
    elif args.command == "dump":
        dump(os.environ["PGDATABASE"], args.archive)
    else:
        if args.command == "restore":
            count = restore(os.environ["PGDATABASE"], args.target, args.archive)
        else:
            count = replay(args.target)
        print(f"Ledger replay complete. Candidates erased: {count}")


if __name__ == "__main__":
    main()
