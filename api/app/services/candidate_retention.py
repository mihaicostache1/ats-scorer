"""Review candidate expiry and validate explicit admin retention actions."""

import uuid
from collections.abc import Sequence
from datetime import datetime, timedelta
from typing import Literal, cast

from fastapi import HTTPException
from sqlalchemy import Select, func, select
from sqlalchemy.orm import Session

from app.models.application import Application
from app.models.candidate import Candidate
from app.models.candidate_retention_extension import CandidateRetentionExtension
from app.models.organization import Organization
from app.schemas.application import ApplicationStatus
from app.schemas.pagination import PaginationMeta
from app.schemas.retention import RetentionCandidate, RetentionDeadline, RetentionReview

_CLOSED_STATUSES = (
    ApplicationStatus.HIRED,
    ApplicationStatus.REJECTED,
    ApplicationStatus.WITHDRAWN,
)


def get_retention_org(
    db: Session, org_id: uuid.UUID, *, lock: Literal["share", "update"] | None = None
) -> Organization:
    query = select(Organization).where(Organization.id == org_id)
    if lock is not None:
        query = query.with_for_update(read=lock == "share", key_share=lock == "update")
    return db.scalars(query).one()


def _due_candidates(
    org: Organization, through: datetime, candidate_ids: Sequence[uuid.UUID] | None = None
) -> Select[tuple[uuid.UUID, str, datetime, datetime]]:
    applications = select(
        Application.candidate_id,
        func.max(Application.closed_at).label("last_application_closed_at"),
    ).where(Application.org_id == org.id)
    extensions = select(
        CandidateRetentionExtension.candidate_id,
        func.max(CandidateRetentionExtension.retain_until).label("retain_until"),
    ).where(CandidateRetentionExtension.org_id == org.id)
    if candidate_ids is not None:
        applications = applications.where(Application.candidate_id.in_(candidate_ids))
        extensions = extensions.where(CandidateRetentionExtension.candidate_id.in_(candidate_ids))

    closures = (
        applications.group_by(Application.candidate_id)
        .having(
            func.count()
            == func.count().filter(
                Application.status.in_(_CLOSED_STATUSES), Application.closed_at.is_not(None)
            )
        )
        .subquery()
    )
    latest_extension = extensions.group_by(CandidateRetentionExtension.candidate_id).subquery()
    # Compute calendar months in UTC so a deadline is independent of the DB session timezone.
    deadline = func.timezone(
        "UTC",
        func.timezone("UTC", closures.c.last_application_closed_at)
        + func.make_interval(0, org.retention_months),
    )
    effective_deadline = func.greatest(deadline, latest_extension.c.retain_until)
    query = (
        select(
            Candidate.id.label("candidate_id"),
            Candidate.full_name,
            closures.c.last_application_closed_at,
            effective_deadline.label("deletion_due_at"),
        )
        .join(closures, closures.c.candidate_id == Candidate.id)
        .outerjoin(latest_extension, latest_extension.c.candidate_id == Candidate.id)
        .where(Candidate.org_id == org.id, effective_deadline <= through)
        .order_by(effective_deadline, Candidate.id)
    )
    # SQLAlchemy 2.1 types a select by each column it lists, which no longer matches the tuple
    # this function promises; the columns and their order are exactly the ones above.
    return cast("Select[tuple[uuid.UUID, str, datetime, datetime]]", query)


def list_due_candidates(
    db: Session, org: Organization, *, now: datetime, days: int, page: int, per_page: int
) -> RetentionReview:
    due = _due_candidates(org, now + timedelta(days=days))
    count = db.scalar(select(func.count()).select_from(due.order_by(None).subquery())) or 0
    rows = db.execute(due.offset((page - 1) * per_page).limit(per_page)).mappings()
    return RetentionReview(
        items=[RetentionCandidate.model_validate(row) for row in rows],
        pagination=PaginationMeta.build(page, per_page, count),
    )


def list_overdue_candidates(
    db: Session, org: Organization, cutoff: datetime
) -> list[RetentionDeadline]:
    due = _due_candidates(org, cutoff)
    rows = db.execute(
        due.with_only_columns(
            due.selected_columns.candidate_id, due.selected_columns.deletion_due_at
        )
    ).mappings()
    return [RetentionDeadline.model_validate(row) for row in rows]


def lock_reviewed_candidates(
    db: Session,
    org: Organization,
    candidate_ids: list[uuid.UUID],
    through: datetime,
    *,
    require_all_due: bool = True,
) -> tuple[dict[uuid.UUID, RetentionCandidate], set[uuid.UUID]]:
    # FOR UPDATE also conflicts with the FK lock used when starting a new application.
    locked = set(
        db.scalars(
            select(Candidate.id)
            .where(Candidate.org_id == org.id, Candidate.id.in_(candidate_ids))
            .order_by(Candidate.id)
            .with_for_update()
        )
    )
    due = {
        row.candidate_id: RetentionCandidate.model_validate(row)
        for row in db.execute(_due_candidates(org, through, sorted(locked))).mappings()
    }
    if require_all_due and locked != due.keys():
        raise HTTPException(409, "A candidate is no longer due in the selected retention window.")
    return due, set(candidate_ids) - locked
