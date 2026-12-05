"""Compute and publish a job's scores without holding locks during inference."""

import asyncio
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from arq import Retry
from ats_scoring import MODEL_VERSION, ScoreExplanation, score_batch
from ats_scoring.schema import ScoreResult
from sqlalchemy import ColumnElement, and_, any_, insert, literal, select, update
from sqlalchemy.dialects.postgresql import ARRAY, UUID
from sqlalchemy.orm import Session, sessionmaker

from app.core.logging import logger
from app.db.session import SessionLocal
from app.models.application import Application
from app.models.application_score import ApplicationScore
from app.models.candidate import Candidate
from app.models.cv_document import CvDocument
from app.models.job import Job
from app.models.job_rescore import JobRescore
from app.models.organization import Organization
from app.services.scorer_models import (
    ModelUnavailable,
    load_scorer_config,
    selected_model,
    selected_model_version,
)
from app.services.scoring_inputs import (
    COMPACT_INPUTS_PREFIX,
    PROCESSING_CV_STATUSES,
    candidate_inputs,
    embedding_fingerprint,
    job_inputs,
    scoring_digest,
)

_VERSION_RETRY_DELAY_SECONDS = 30


def _uuid_array(ids: Sequence[uuid.UUID]) -> ColumnElement[bool]:
    return any_(literal(list(ids), type_=ARRAY(UUID(as_uuid=True))))


@dataclass(frozen=True)
class _ApplicationInputs:
    id: uuid.UUID
    profile: dict[str, Any]
    names: list[str]
    embedding: tuple[float, ...] | None
    ready: bool
    inputs_hash: str
    current_id: uuid.UUID | None
    current_model: str | None
    current_hash: str | None

    def already_scored(self, version: str) -> bool:
        return self.current_model == version and self.current_hash == self.inputs_hash


@dataclass(frozen=True)
class ScoringRun:
    written: int
    waiting_for_cv: bool = False


def _job(db: Session, job_id: uuid.UUID, org_id: uuid.UUID, *, lock: bool = False) -> Job | None:
    query = select(Job).where(Job.id == job_id, Job.org_id == org_id)
    # Requirements edits must wait, but a profile update can still insert a
    # rescoring request whose foreign key takes a key-share lock on this job.
    return db.scalars(query.with_for_update(key_share=True) if lock else query).one_or_none()


def _applications(
    session: Session, job: Job, job_hash: str, ids: Sequence[uuid.UUID] | None = None
) -> tuple[list[_ApplicationInputs], bool]:
    cv_status = (
        select(CvDocument.status)
        .where(CvDocument.org_id == job.org_id, CvDocument.candidate_id == Candidate.id)
        .order_by(CvDocument.created_at.desc(), CvDocument.id.desc())
        .limit(1)
        .scalar_subquery()
    )
    query = (
        select(
            Application.id,
            Candidate,
            cv_status,
            ApplicationScore.id,
            ApplicationScore.model_version,
            ApplicationScore.inputs_hash,
        )
        .select_from(Application)
        .join(Candidate, Candidate.id == Application.candidate_id)
        .outerjoin(
            ApplicationScore,
            and_(
                ApplicationScore.application_id == Application.id,
                ApplicationScore.org_id == Application.org_id,
                ApplicationScore.is_current,
            ),
        )
        .where(
            Application.job_id == job.id,
            Application.org_id == job.org_id,
            Candidate.org_id == job.org_id,
        )
        .order_by(Application.id)
    )
    if ids is not None:
        query = query.where(Application.id == _uuid_array(ids))

    inputs = []
    waiting_for_cv = False
    legacy_job_hash = None
    for id_, candidate, status, current_id, current_model, current_hash in session.execute(query):
        # Apply this on both reads so a CV uploaded during inference also defers publication.
        if status in PROCESSING_CV_STATUSES:
            waiting_for_cv = True
            continue
        uses_legacy = current_hash is not None and not current_hash.startswith(
            COMPACT_INPUTS_PREFIX
        )
        if uses_legacy and legacy_job_hash is None:
            legacy_job_hash = scoring_digest(*job_inputs(job))
        snapshot = candidate_inputs(
            candidate, status, job_hash, legacy_job_hash=legacy_job_hash if uses_legacy else None
        )
        inputs.append(
            _ApplicationInputs(
                id=id_,
                profile=snapshot.profile,
                names=snapshot.names,
                embedding=snapshot.embedding,
                ready=snapshot.ready,
                inputs_hash=snapshot.inputs_hash,
                current_id=current_id,
                current_model=current_model,
                current_hash=snapshot.inputs_hash
                if snapshot.legacy_hash is not None and current_hash == snapshot.legacy_hash
                else current_hash,
            )
        )
    return inputs, waiting_for_cv


def _publish(
    sessions: sessionmaker[Session],
    org_id: uuid.UUID,
    job_id: uuid.UUID,
    job_hash: str,
    model_version: str,
    pending: dict[uuid.UUID, _ApplicationInputs],
    explanations: dict[uuid.UUID, ScoreExplanation],
    request_id: uuid.UUID | None,
) -> ScoringRun:
    with sessions.begin() as db:
        # Serialize publishes for this job and prevent a requirements edit while committing.
        job = _job(db, job_id, org_id, lock=True)
        if job is None:
            return ScoringRun(0)
        fields, embedding = job_inputs(job)
        if scoring_digest(fields, embedding_fingerprint(embedding)) != job_hash:
            return ScoringRun(0)

        # Lock candidates before applications, in a stable order across jobs. Profile saves
        # need the candidate lock, including parser transitions that make a CV scorable.
        ids = list(pending)
        targets = (
            Application.org_id == org_id,
            Application.job_id == job_id,
            Application.id == _uuid_array(ids),
        )
        db.execute(
            select(Candidate.id)
            .join(Application, Application.candidate_id == Candidate.id)
            .where(Candidate.org_id == org_id, *targets)
            .order_by(Candidate.id)
            .with_for_update(of=Candidate)
        ).all()
        db.execute(
            select(Application.id).where(*targets).order_by(Application.id).with_for_update()
        ).all()

        # Hold the selection stable until publication. Take this after the input
        # locks, in the same order as edits that schedule a rescore.
        if (
            db.scalar(
                select(Organization.id).where(Organization.id == org_id).with_for_update(read=True)
            )
            is None
            or db.scalar(select(selected_model_version(org_id))) != model_version
        ):
            return ScoringRun(0)

        if (
            request_id is not None
            and db.scalar(
                select(JobRescore.job_id)
                .where(JobRescore.job_id == job_id, JobRescore.request_id == request_id)
                .with_for_update()
            )
            is None
        ):
            return ScoringRun(0)

        applications, waiting_for_cv = _applications(db, job, job_hash, ids)
        previous_ids = []
        outcomes = []
        for current in applications:
            original = pending[current.id]
            if current.inputs_hash != original.inputs_hash or current.already_scored(model_version):
                continue
            if current.current_id is not None:
                previous_ids.append(current.current_id)
            explanation = explanations.get(current.id)
            outcomes.append(
                {
                    "org_id": org_id,
                    "application_id": current.id,
                    "status": "scored" if explanation else "needs_review",
                    "score": explanation.total if explanation else None,
                    "band": explanation.band if explanation else None,
                    "explanation": explanation.model_dump(mode="json") if explanation else None,
                    "model_version": model_version,
                    "inputs_hash": current.inputs_hash,
                }
            )
        if previous_ids:
            db.execute(
                update(ApplicationScore)
                .where(
                    ApplicationScore.org_id == org_id,
                    ApplicationScore.id == _uuid_array(previous_ids),
                )
                .values(is_current=False)
            )
        if outcomes:
            db.execute(insert(ApplicationScore).execution_options(dml_strategy="raw"), outcomes)
    return ScoringRun(len(outcomes), waiting_for_cv)


def score_job_applications(
    sessions: sessionmaker[Session], org_id: uuid.UUID, job_id: uuid.UUID
) -> int:
    """Score changed applications of one job and return the number of outcomes published."""
    return run_job_scoring(sessions, org_id, job_id).written


def run_job_scoring(
    sessions: sessionmaker[Session],
    org_id: uuid.UUID,
    job_id: uuid.UUID,
    *,
    request_id: uuid.UUID | None = None,
    model_version: str | None = None,
) -> ScoringRun:
    """Score a job and report if any applications were skipped during CV processing."""
    with sessions() as db:
        job = _job(db, job_id, org_id)
        if job is None:
            return ScoringRun(0)
        model = selected_model(db, org_id)
        version = model.version if model is not None else MODEL_VERSION
        if model_version is not None and model_version != version:
            if model is None and request_id is None:
                raise ModelUnavailable(f"This worker ships {version}.")
            return ScoringRun(0)
        config = load_scorer_config(model)
        job_fields, job_embedding = job_inputs(job)
        job_hash = scoring_digest(job_fields, embedding_fingerprint(job_embedding))
        applications, waiting_for_cv = _applications(db, job, job_hash)
        pending = {item.id: item for item in applications if not item.already_scored(version)}
    if not pending:
        return ScoringRun(0, waiting_for_cv)

    eligible = [item for item in pending.values() if item.ready]
    explanations = {}
    if eligible:
        results: list[ScoreResult | None] = score_batch(
            job_fields,
            [item.profile for item in eligible],
            additional_names=[item.names for item in eligible],
            candidate_embeddings=[item.embedding for item in eligible],
            job_embedding=job_embedding,
            config=config,
        )
        for item, result in zip(eligible, results, strict=True):
            if result is None:
                continue
            try:
                explanation = ScoreExplanation.model_validate(result["explanation"])
                if (
                    result["model_version"] != version
                    or explanation.model_version != version
                    or explanation.total != result["total"]
                ):
                    raise ValueError("Score explanation disagrees with the score or model version")
            except (KeyError, ValueError):
                logger.error(
                    "Invalid score explanation for job_id=%s application_id=%s", job_id, item.id
                )
                raise
            explanations[item.id] = explanation
    result = _publish(
        sessions, org_id, job_id, job_hash, version, pending, explanations, request_id
    )
    return ScoringRun(result.written, waiting_for_cv or result.waiting_for_cv)


async def score_job(ctx: dict[str, Any], org_id: str, job_id: str, model_version: str) -> int:
    """Arq task for a tenant's job pinned to the enqueuer's selected version."""
    sessions: sessionmaker[Session] = ctx.get("sessions") or SessionLocal
    try:
        result = await asyncio.to_thread(
            run_job_scoring,
            sessions,
            uuid.UUID(org_id),
            uuid.UUID(job_id),
            model_version=model_version,
        )
    except ModelUnavailable as exc:
        logger.warning(
            "Deferring scoring for job_id=%s requested_model=%s: %s",
            job_id,
            model_version,
            exc,
        )
        raise Retry(defer=_VERSION_RETRY_DELAY_SECONDS) from exc
    return result.written
