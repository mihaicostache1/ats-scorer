"""Shared visibility rules for shortlisted applications and candidates."""

import uuid

from sqlalchemy import ColumnElement, SQLColumnExpression, or_, select

from app.models.application import Application
from app.models.candidate import Candidate
from app.models.job import Job
from app.models.pipeline_stage import PipelineStage
from app.schemas.application import ApplicationStatus

_SHORTLIST_STAGES = ("screening", "interview", "offer", "hired")
_SHORTLIST_STATUSES = (ApplicationStatus.ACTIVE, ApplicationStatus.HIRED)


def _shortlisted(
    org_id: SQLColumnExpression[uuid.UUID],
    job_id: SQLColumnExpression[uuid.UUID],
    stage_id: SQLColumnExpression[uuid.UUID],
    status: SQLColumnExpression[str],
) -> ColumnElement[bool]:
    # Core aliases keep this authorization subquery independent of ORM loader criteria.
    stage = PipelineStage.__table__.alias("shortlist_stage")
    job = Job.__table__.alias("shortlist_job")
    return (
        select(1)
        .select_from(stage.join(job, job.c.org_id == stage.c.org_id))
        .where(
            stage.c.id == stage_id,
            stage.c.org_id == org_id,
            job.c.id == job_id,
            or_(stage.c.job_id.is_(None), stage.c.job_id == job_id),
            stage.c.stage_type.in_(_SHORTLIST_STAGES),
            status.in_(_SHORTLIST_STATUSES),
        )
        .correlate_except(stage, job)
        .exists()
    )


def shortlisted_application() -> ColumnElement[bool]:
    return _shortlisted(
        Application.org_id, Application.job_id, Application.stage_id, Application.status
    )


def shortlisted_candidate() -> ColumnElement[bool]:
    application = Application.__table__.alias("shortlist_application")
    return (
        select(1)
        .select_from(application)
        .where(
            application.c.candidate_id == Candidate.id,
            application.c.org_id == Candidate.org_id,
            _shortlisted(
                application.c.org_id,
                application.c.job_id,
                application.c.stage_id,
                application.c.status,
            ),
        )
        .correlate_except(application)
        .exists()
    )
