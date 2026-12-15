"""One empty file per globally unique candidate UUID, outside the database."""

import os
from pathlib import Path
from uuid import UUID

from sqlalchemy import any_, event, literal, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.candidate_deletion import CandidateDeletion


def _sync(directory: Path) -> None:
    fd = os.open(directory, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def record_deletion(db: Session, candidate_id: UUID) -> None:
    target = Path(settings.DELETION_LEDGER_DIR) / str(candidate_id)
    if target.is_file():  # Replay of a previously recorded deletion.
        return
    db.info.setdefault("deletion_ids", set()).add(candidate_id)


@event.listens_for(Session, "before_commit")
def _stage(db: Session) -> None:
    if db.in_nested_transaction() or "deletion_ids" not in db.info:
        return
    db.flush()
    # Ignore receipts rolled back to a savepoint before the outer commit.
    ids = db.scalars(
        select(CandidateDeletion.candidate_id).where(
            CandidateDeletion.candidate_id == any_(literal(list(db.info["deletion_ids"])))
        )
    )
    directory = Path(settings.DELETION_LEDGER_DIR)
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    targets = [directory / str(uid) for uid in ids]
    db.info["deletion_targets"] = targets
    for target in targets:
        target.with_suffix(".pending").touch(mode=0o600, exist_ok=False)
    _sync(directory)


@event.listens_for(Session, "after_commit")
def _publish(db: Session) -> None:
    if db.in_nested_transaction():
        return
    targets = db.info.pop("deletion_targets", None)
    if targets:
        for target in targets:
            target.with_suffix(".pending").rename(target)
        _sync(targets[0].parent)


@event.listens_for(Session, "after_transaction_end")
def _forget(db: Session, transaction: object) -> None:
    # A connection loss during COMMIT has an unknown outcome. Leave staged markers
    # for explicit reconciliation instead of silently losing an erasure.
    if not db.in_transaction():
        db.info.pop("deletion_ids", None)
        db.info.pop("deletion_targets", None)


def mark_initialized(directory: Path) -> None:
    (directory / ".initialized").touch(mode=0o600)
    _sync(directory)


def read_ledger(directory: Path) -> set[UUID]:
    if not (directory / ".initialized").is_file():
        raise FileNotFoundError("Missing or uninitialized deletion ledger")
    ids = set()
    for marker in directory.iterdir():
        if marker.suffix == ".pending":
            raise ValueError("Unresolved deletion in ledger. Reconcile before restoring.")
        if marker.is_symlink() or not marker.is_file() or marker.stat().st_size:
            raise ValueError("Invalid deletion marker")
        if marker.name == ".initialized":
            continue
        candidate_id = UUID(marker.name)
        if str(candidate_id) != marker.name:
            raise ValueError("Invalid deletion UUID")
        ids.add(candidate_id)
    return ids
