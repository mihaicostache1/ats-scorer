"""Integration tests use disposable PostgreSQL databases and real PG17 clients."""

import subprocess
import sys
from pathlib import Path
from uuid import uuid4

import pytest
from alembic.config import Config
from psycopg import connect, sql
from psycopg.errors import DuplicateDatabase
from sqlalchemy import create_engine, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool

from alembic import command
from app.core.config import settings
from app.models import (
    AuditEvent,
    Candidate,
    CandidateDeletion,
    ConsentRecord,
    CvDocument,
    Organization,
)
from app.services.candidate_deletion import purge_candidate_files, request_candidate_deletion
from app.services.deletion_ledger import mark_initialized, read_ledger
from scripts import backup
from scripts.backup import database, dump, replay, restore, seed


@pytest.fixture
def databases(monkeypatch):
    url = make_url(settings.DATABASE_URL)
    for key, value in {
        "PGHOST": url.host,
        "PGPORT": url.port,
        "PGUSER": url.username,
        "PGPASSWORD": url.password,
    }.items():
        if value is not None:
            monkeypatch.setenv(key, str(value))
    source = "ats_source_" + uuid4().hex
    target = "ats_scratch_" + uuid4().hex
    with connect(dbname=url.database, autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(source)))
        try:
            monkeypatch.setattr(settings, "DATABASE_MIGRATION_URL", str(database(source)))
            # Prevent Alembic from replacing pytest's handlers and disabling app loggers.
            monkeypatch.setattr("logging.config.fileConfig", lambda *args, **kwargs: None)
            command.upgrade(Config("alembic.ini"), "head")
            monkeypatch.setenv("PGDATABASE", source)
            monkeypatch.setenv("DELETION_LEDGER_DIR", settings.DELETION_LEDGER_DIR)
            yield source, target
        finally:
            for name in (target, source):
                admin.execute(sql.SQL("DROP DATABASE IF EXISTS {}").format(sql.Identifier(name)))


def sessions(name):
    return sessionmaker(create_engine(database(name), poolclass=NullPool))


def add_candidates(db, *ids):
    org = uuid4()
    db.add(Organization(id=org, name="Test", slug=str(org)))
    db.flush()
    for uid in ids:
        db.add(Candidate(id=uid, org_id=org, full_name="Test", email="test@example.org"))
    db.flush()
    return org


def cli(*args):
    return subprocess.run(
        [sys.executable, "-m", "scripts.backup", *args], check=True, capture_output=True, text=True
    ).stdout


async def test_cli_restore_replays_deletions_and_cleans_only_erased_files(
    databases, tmp_path, cv_storage
):
    source, target = databases
    archive = tmp_path / "test.dump"
    ledger = Path(settings.DELETION_LEDGER_DIR)
    erased, kept, second, earlier = (uuid4() for _ in range(4))
    with sessions(source).begin() as db:
        org = add_candidates(db, erased, kept, earlier)
        other_org = add_candidates(db, second)
        for uid in (erased, kept):
            key = f"cvs/{uid}.pdf"
            cv_storage.save(key, b"example")
            db.add(
                CvDocument(
                    org_id=org,
                    candidate_id=uid,
                    storage_key=key,
                    original_filename="private.pdf",
                    content_type="application/pdf",
                    size_bytes=7,
                    sha256="a" * 64,
                    extracted_text="private",
                )
            )
        db.get(Candidate, erased).cv_file_path = "legacy/file.pdf"
        cv_storage.save("legacy/file.pdf", b"legacy")
        db.add(
            ConsentRecord(
                org_id=org,
                candidate_id=erased,
                status="granted",
                candidate_email_hash="a" * 64,
                notes="private",
                ip_address="127.0.0.1",
                user_agent="private",
            )
        )
        request_candidate_deletion(db, org, earlier, actor_id=None)

    # A fresh ledger must also capture receipts that predate rollout.
    (ledger / str(earlier)).unlink()
    cli("seed")
    assert read_ledger(ledger) == {earlier}
    cli("dump", archive)
    assert archive.stat().st_mode & 0o077 == 0
    with sessions(source).begin() as db:
        request_candidate_deletion(db, org, erased, actor_id=None)
        request_candidate_deletion(db, other_org, second, actor_id=None)
    assert read_ledger(ledger) == {earlier, erased, second}
    assert "Candidates erased: 2" in cli("restore", archive, target)
    assert "Candidates erased: 0" in cli("replay", target)
    with pytest.raises(DuplicateDatabase):
        restore(source, target, archive)

    restored = sessions(target)
    with restored() as db:
        assert db.scalars(select(Candidate.id)).all() == [kept]
        assert db.scalars(select(CvDocument.candidate_id)).all() == [kept]
        consent = db.scalars(select(ConsentRecord)).one()
        assert consent.candidate_email_hash == "a" * 64
        assert (consent.candidate_id, consent.notes, consent.ip_address, consent.user_agent) == (
            None,
            None,
            None,
            None,
        )
        events = db.execute(
            select(AuditEvent.org_id, AuditEvent.target_id).where(
                AuditEvent.action == "delete_candidate"
            )
        ).all()
        assert len(events) == 3
        assert set(events) == {(org, earlier), (org, erased), (other_org, second)}
        pending = db.scalars(
            select(CandidateDeletion).where(CandidateDeletion.status == "pending")
        ).one()
        assert pending.candidate_id == erased
        assert pending.storage_keys == [f"cvs/{erased}.pdf", "legacy/file.pdf"]
        assert (
            db.scalar(text("SELECT extname FROM pg_extension WHERE extname='vector'")) == "vector"
        )
        assert not db.scalar(text("SELECT has_table_privilege('ats_app','audit_events','DELETE')"))
    ctx = {"sessions": restored, "storage": cv_storage}
    assert await purge_candidate_files(ctx) == 1
    assert await purge_candidate_files(ctx) == 0
    assert not cv_storage.exists(f"cvs/{erased}.pdf")
    assert not cv_storage.exists("legacy/file.pdf")
    assert cv_storage.exists(f"cvs/{kept}.pdf")
    with restored() as db:
        assert all(
            r.status == "completed" and not r.storage_keys
            for r in db.scalars(select(CandidateDeletion))
        )
    # Neither restore nor scratch cleanup should affect live receipts.
    with sessions(source)() as db:
        assert (
            db.scalar(
                select(CandidateDeletion.status).where(CandidateDeletion.candidate_id == erased)
            )
            == "pending"
        )


def test_standalone_replay_is_atomic_and_retryable(databases, tmp_path, monkeypatch):
    source, target = databases
    ids = {uuid4(), uuid4()}
    with sessions(source).begin() as db:
        org = add_candidates(db, *ids)
    archive = tmp_path / "before.dump"
    dump(source, archive)
    assert restore(source, target, archive) == 0
    with sessions(source).begin() as db:
        for uid in ids:
            request_candidate_deletion(db, org, uid, actor_id=None)
        # This person was created and deleted entirely after the snapshot.
        absent = uuid4()
        request_candidate_deletion(db, add_candidates(db, absent), absent, actor_id=None)

    calls = []

    def skip_second(db, org_id, candidate_id, **kwargs):
        calls.append(candidate_id)
        if len(calls) == 1:
            return request_candidate_deletion(db, org_id, candidate_id, **kwargs)
        return None

    with monkeypatch.context() as patch:
        patch.setattr(backup, "request_candidate_deletion", skip_second)
        with pytest.raises(RuntimeError, match="remain"):
            replay(target)
    assert set(calls) == ids
    with sessions(target)() as db:
        assert set(db.scalars(select(Candidate.id))) == ids
        assert db.scalar(select(CandidateDeletion.id)) is None
        assert (
            db.scalar(select(AuditEvent.id).where(AuditEvent.action == "delete_candidate")) is None
        )
    assert replay(target) == 2
    assert replay(target) == 0
    (Path(settings.DELETION_LEDGER_DIR) / str(calls[0])).unlink()
    with pytest.raises(ValueError, match="missing deletions"):
        replay(target)
    seed(source)
    assert replay(target) == 0


def test_dump_never_overwrites_or_publishes_partial_archives(databases, tmp_path, monkeypatch):
    source, _ = databases
    folder = tmp_path / "archives"
    folder.mkdir()
    original = folder / "existing.dump"
    original.write_bytes(b"keep")
    with pytest.raises(FileExistsError):
        dump(source, original)
    assert original.read_bytes() == b"keep"

    def broken_dump(cmd, *, stdout, check):
        stdout.write(b"partial")
        raise subprocess.CalledProcessError(1, cmd)

    monkeypatch.setattr(backup.subprocess, "run", broken_dump)
    with pytest.raises(subprocess.CalledProcessError):
        dump(source, folder / "partial.dump")
    assert list(folder.iterdir()) == [original]


def test_truncated_archive_cannot_partially_restore(databases, tmp_path):
    source, target = databases
    archive = tmp_path / "truncated.dump"
    dump(source, archive)
    with archive.open("r+b") as stream:
        stream.truncate(archive.stat().st_size - 100)
    with pytest.raises(subprocess.CalledProcessError):
        restore(source, target, archive)
    with sessions(target)() as db:
        assert db.scalar(text("SELECT to_regclass('public.candidates')")) is None
    with sessions(source)() as db:
        assert db.scalar(text("SELECT to_regclass('public.candidates')")) == "candidates"


@pytest.mark.parametrize(
    "target", ["ats", "postgres", "ats_scratch_x;DROP", "ats_scratch_" + "x" * 52]
)
def test_reject_unsafe_target_before_connecting(target, tmp_path):
    with pytest.raises(ValueError):
        restore("postgres", target, tmp_path / "unused.dump")


@pytest.mark.parametrize(
    "issue",
    ["absent", "uninitialized", "pending", "bad-id", "hex", "nonempty", "directory", "symlink"],
)
def test_restore_and_replay_require_valid_ledger(issue, tmp_path):
    directory = Path(settings.DELETION_LEDGER_DIR)
    if issue != "absent":
        directory.mkdir()
    if issue not in ("absent", "uninitialized"):
        mark_initialized(directory)
        marker = directory / str(uuid4())
        if issue == "pending":
            marker.with_suffix(".pending").touch()
        elif issue == "bad-id":
            (directory / "bad-id").touch()
        elif issue == "hex":
            (directory / uuid4().hex).touch()
        elif issue == "nonempty":
            marker.write_bytes(b"unexpected")
        elif issue == "directory":
            marker.mkdir()
        else:
            marker.symlink_to(directory / ".initialized")
    error = FileNotFoundError if issue in ("absent", "uninitialized") else ValueError
    with pytest.raises(error):
        replay("ats_scratch_missing")
    with pytest.raises(error):
        restore("postgres", "ats_scratch_missing", tmp_path / "unused.dump")


def test_ledger_tracks_only_committed_receipts(committed_db):
    db = committed_db
    kept, erased = uuid4(), uuid4()
    org = add_candidates(db, kept, erased)
    db.commit()
    ledger = Path(settings.DELETION_LEDGER_DIR)
    ledger.mkdir()
    mark_initialized(ledger)

    request_candidate_deletion(db, org, kept, actor_id=None)
    db.flush()
    db.rollback()
    assert read_ledger(ledger) == set()
    with db.begin():
        assert request_candidate_deletion(db, uuid4(), kept, actor_id=None) is None
        assert request_candidate_deletion(db, org, uuid4(), actor_id=None) is None
        savepoint = db.begin_nested()
        request_candidate_deletion(db, org, kept, actor_id=None)
        db.flush()
        savepoint.rollback()
        with db.begin_nested():
            request_candidate_deletion(db, org, erased, actor_id=None)
        assert read_ledger(ledger) == set()

    with db.begin():
        assert request_candidate_deletion(db, org, erased, actor_id=None) is None
    assert read_ledger(ledger) == {erased}
    assert (ledger / str(erased)).stat().st_mode & 0o077 == 0
    assert db.scalars(select(Candidate.id)).all() == [kept]


def test_unwritable_ledger_aborts_deletion(committed_db):
    db = committed_db
    uid = uuid4()
    org = add_candidates(db, uid)
    db.commit()
    # A regular file in place of the mount fails even under a privileged CI user.
    Path(settings.DELETION_LEDGER_DIR).touch()
    with pytest.raises(OSError), db.begin():
        request_candidate_deletion(db, org, uid, actor_id=None)
    assert db.scalar(select(Candidate.id)) == uid
    assert db.scalar(select(CandidateDeletion.id)) is None
    assert db.scalar(select(AuditEvent.id)) is None


def test_interrupted_publish_blocks_recovery_until_reconciled(db_engine, monkeypatch):
    uid = uuid4()
    with Session(db_engine) as db, db.begin():
        org = add_candidates(db, uid)
    directory = Path(settings.DELETION_LEDGER_DIR)
    directory.mkdir()
    mark_initialized(directory)

    def interrupted(*args):
        raise OSError("interrupted rename")

    with monkeypatch.context() as patch:
        patch.setattr(Path, "rename", interrupted)
        with (
            pytest.raises(OSError, match="interrupted rename"),
            Session(db_engine) as db,
            db.begin(),
        ):
            request_candidate_deletion(db, org, uid, actor_id=None)
    with pytest.raises(ValueError, match="Unresolved"):
        replay("ats_scratch_unresolved")
    with Session(db_engine) as db:
        assert db.scalar(select(Candidate.id)) is None
        assert db.scalar(select(CandidateDeletion.candidate_id)) == uid
    (directory / f"{uid}.pending").rename(directory / str(uid))
    assert read_ledger(directory) == {uid}
