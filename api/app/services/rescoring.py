"""Coalesce scoring requests and drain them through the B-18 scorer."""

import asyncio
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from time import monotonic
from typing import Any

from ats_scoring import MODEL_VERSION, parse_model_version
from sqlalchemy import Select, func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import settings
from app.core.logging import logger
from app.db.session import SessionLocal
from app.models.application import Application
from app.models.candidate import Candidate
from app.models.job import Job
from app.models.job_rescore import JobRescore
from app.models.organization import Organization
from app.services.scorer_models import selected_model_version
from app.services.scoring_pipeline import ScoringRun, run_job_scoring

_DEBOUNCE = timedelta(seconds=5)
_EMBEDDING_GRACE_PERIOD = timedelta(minutes=1)
_LEASE = timedelta(minutes=6)
_MAX_ATTEMPTS = 5
_BATCH_TIME_SECONDS = 60
_BATCH_SIZE = 20


def schedule_rescores(
    db: Session, job_ids: Select[uuid.UUID], *, wait_for_embeddings: bool = True
) -> int:
    """Keep the latest request for each job in the caller's write transaction."""
    jobs = job_ids.subquery()
    target = Job.__table__
    # Serialize selection with activation. Read the selected versions in a new
    # statement so a switch that held the lock is visible after we acquire it.
    org_ids = db.scalars(
        select(Organization.id)
        .where(
            Organization.id.in_(select(target.c.org_id).where(target.c.id.in_(select(jobs.c[0]))))
        )
        .order_by(Organization.id)
        .with_for_update(read=True)
    ).all()
    if not org_ids:
        return 0

    now = func.clock_timestamp()
    request = insert(JobRescore).from_select(
        ["job_id", "request_id", "model_version", "run_after", "wait_for_embeddings_until"],
        select(
            target.c.id,
            func.gen_random_uuid(),
            selected_model_version(target.c.org_id),
            now + _DEBOUNCE,
            now + (_EMBEDDING_GRACE_PERIOD if wait_for_embeddings else _DEBOUNCE),
        )
        .where(target.c.id.in_(select(jobs.c[0])), target.c.org_id.in_(org_ids))
        .order_by(target.c.id),
    )
    scheduled = request.on_conflict_do_update(
        index_elements=[JobRescore.job_id],
        set_={
            "request_id": request.excluded.request_id,
            "model_version": request.excluded.model_version,
            "run_after": request.excluded.run_after,
            "wait_for_embeddings_until": func.greatest(
                JobRescore.wait_for_embeddings_until, request.excluded.wait_for_embeddings_until
            ),
            "attempts": 0,
            # Keep an active lease so concurrent edits cannot start a second inference.
        },
    ).returning(JobRescore.job_id)
    return db.scalar(select(func.count()).select_from(scheduled.cte())) or 0


@dataclass(frozen=True)
class _Lease:
    job_id: uuid.UUID
    org_id: uuid.UUID
    request_id: uuid.UUID
    model_version: str
    until: datetime


def _claim(sessions: sessionmaker[Session]) -> _Lease | None:
    with sessions.begin() as db:
        # A hybrid variant can change weights and thresholds. Scorer code,
        # vocabulary and embedding model must match the installed release.
        version = parse_model_version(MODEL_VERSION)
        supported = JobRescore.model_version == MODEL_VERSION
        if version is not None:
            supported = JobRescore.model_version.startswith(
                f"{version.scorer}+w.", autoescape=True
            ) & JobRescore.model_version.endswith(
                f".e.{version.embedding}.t.{version.taxonomy}", autoescape=True
            )
        query = (
            select(JobRescore, Job.org_id, func.now())
            .join(Job, Job.id == JobRescore.job_id)
            .where(
                supported,
                JobRescore.run_after <= func.now(),
                or_(JobRescore.lease_until.is_(None), JobRescore.lease_until <= func.now()),
            )
            .order_by(JobRescore.run_after, JobRescore.job_id)
            .limit(1)
            .with_for_update(of=JobRescore, skip_locked=True)
        )
        if settings.ATS_EMBEDDING_MODEL_DIR:
            missing_candidate_embedding = (
                select(Application.id)
                .join(Candidate, Candidate.id == Application.candidate_id)
                .where(
                    Application.job_id == Job.id,
                    Application.org_id == Job.org_id,
                    Candidate.org_id == Job.org_id,
                    Candidate.embedding_ready,
                    Candidate.embedding_model_version.is_(None),
                )
                .exists()
            )
            query = query.where(
                or_(
                    JobRescore.wait_for_embeddings_until <= func.now(),
                    Job.embedding_model_version.is_not(None) & ~missing_candidate_embedding,
                )
            )
        row = db.execute(query).one_or_none()
        if row is None:
            return None
        work, org_id, now = row
        until = now + _LEASE
        work.lease_until = until
        work.attempts += 1
        return _Lease(work.job_id, org_id, work.request_id, work.model_version, until)


def _finish(sessions: sessionmaker[Session], lease: _Lease, result: ScoringRun | None) -> None:
    with sessions.begin() as db:
        row = db.execute(
            select(JobRescore, func.now())
            .where(JobRescore.job_id == lease.job_id, JobRescore.lease_until == lease.until)
            .with_for_update()
        ).one_or_none()
        if row is None:
            return
        work, now = row
        work.lease_until = None
        if work.request_id != lease.request_id:
            return
        if result is None:
            work.run_after = (
                now + timedelta(seconds=30 * 2 ** (work.attempts - 1))
                if work.attempts < _MAX_ATTEMPTS
                else None
            )
        elif result.waiting_for_cv:
            work.attempts = 0
            work.run_after = now + timedelta(seconds=30)
        else:
            db.delete(work)


def _drain_rescores(sessions: sessionmaker[Session]) -> int:
    deadline = monotonic() + _BATCH_TIME_SECONDS
    written = 0
    for _ in range(_BATCH_SIZE):
        if monotonic() >= deadline or (lease := _claim(sessions)) is None:
            break
        try:
            result = run_job_scoring(
                sessions,
                lease.org_id,
                lease.job_id,
                request_id=lease.request_id,
                model_version=lease.model_version,
            )
        except Exception as exc:
            result = None
            logger.error(
                "Rescoring failed for job_id=%s error_type=%s", lease.job_id, type(exc).__name__
            )
        _finish(sessions, lease, result)
        if result is not None:
            written += result.written
    return written


async def rescore_pending(ctx: dict[str, Any]) -> int:
    """Score due jobs using a lease that survives worker restarts."""
    sessions: sessionmaker[Session] = ctx.get("sessions") or SessionLocal
    return await asyncio.to_thread(_drain_rescores, sessions)
