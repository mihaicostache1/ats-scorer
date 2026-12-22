"""Read B-18 outcomes without running the scorer."""

import uuid
from datetime import datetime
from operator import itemgetter
from typing import Any, cast

from ats_scoring import EMBEDDING_MODEL_VERSION
from ats_scoring.explanation import TEMPLATES
from ats_scoring.skills import normalize_skill
from fastapi import HTTPException
from sqlalchemy import ColumnElement, Select, and_, case, func, or_, select
from sqlalchemy.orm import Session, load_only

from app.core.shortlist import shortlisted_application
from app.models.application import Application
from app.models.application_score import ApplicationScore
from app.models.candidate import Candidate
from app.models.cv_document import CvDocument
from app.models.job import Job
from app.models.pipeline_stage import PipelineStage
from app.models.score import Score
from app.schemas.cv_document import CvStatus
from app.schemas.job import SortOrder
from app.schemas.pagination import PaginationMeta
from app.schemas.ranking import (
    ApplicationComparison,
    ComparedApplication,
    RankedCandidate,
    RankedCandidatesPage,
    RankedCandidatesResponse,
    RankingSort,
    ScoreResponse,
    ScoreStatus,
)
from app.services.candidate_qualifications import redacted_qualifications
from app.services.scorer_models import selected_model_version
from app.services.scoring_inputs import (
    COMPACT_INPUTS_PREFIX,
    PROCESSING_CV_STATUSES,
    embedding_values,
    job_fields,
    ranking_inputs_hash,
    scoring_digest,
)

_REVIEW = (CvStatus.NEEDS_REVIEW.value, CvStatus.FAILED.value)


def _embedding_columns(
    model: type[Candidate] | type[Job], compact: ColumnElement[bool]
) -> tuple[ColumnElement[Any], ColumnElement[Any]]:
    compatible = model.embedding_model_version == EMBEDDING_MODEL_VERSION
    return (
        case(
            (
                compact & compatible,
                func.encode(func.sha256(func.vector_send(model.embedding)), "hex"),
            )
        ),
        case((~compact & compatible, model.embedding)),
    )


def _outcomes(org_id: uuid.UUID, *columns: Any) -> Select[Any]:
    cv_status = (
        select(CvDocument.status)
        .where(CvDocument.org_id == org_id, CvDocument.candidate_id == Application.candidate_id)
        .order_by(CvDocument.created_at.desc(), CvDocument.id.desc())
        .limit(1)
        .correlate(Application)
        .scalar_subquery()
    )
    compact = ApplicationScore.inputs_hash.startswith(COMPACT_INPUTS_PREFIX)
    candidate_hash, candidate_vector = _embedding_columns(Candidate, compact)
    job_hash, job_vector = _embedding_columns(Job, compact)
    query = (
        select(
            Application.id.label("application_id"),
            Job,
            Candidate,
            cv_status.label("cv_status"),
            ApplicationScore.status.label("stored_status"),
            ApplicationScore.inputs_hash,
            ApplicationScore.score,
            ApplicationScore.band,
            ApplicationScore.model_version,
            ApplicationScore.computed_at,
            selected_model_version(org_id).label("active_model_version"),
            compact.label("compact"),
            candidate_hash.label("candidate_embedding_hash"),
            candidate_vector.label("legacy_candidate_embedding"),
            job_hash.label("job_embedding_hash"),
            job_vector.label("legacy_job_embedding"),
            *columns,
        )
        .select_from(Application)
        .join(Job, and_(Job.id == Application.job_id, Job.org_id == org_id))
        .join(Candidate, and_(Candidate.id == Application.candidate_id, Candidate.org_id == org_id))
        .join(
            PipelineStage,
            and_(
                PipelineStage.id == Application.stage_id,
                PipelineStage.org_id == org_id,
                or_(PipelineStage.job_id.is_(None), PipelineStage.job_id == Application.job_id),
            ),
        )
        .outerjoin(
            ApplicationScore,
            and_(
                ApplicationScore.application_id == Application.id,
                ApplicationScore.org_id == org_id,
                ApplicationScore.is_current,
            ),
        )
        .where(Application.org_id == org_id)
        .options(
            load_only(
                Job.id,
                Job.org_id,
                Job.title,
                Job.description,
                Job.required_skills,
                Job.preferred_skills,
                Job.min_experience_years,
            ),
            load_only(
                Candidate.id,
                Candidate.full_name,
                Candidate.parsed_data,
                Candidate.parsed_data_original,
                Candidate.embedding_name_aliases,
            ),
        )
        .execution_options(populate_existing=True)
    )
    # The column list is built dynamically (`*columns`), so SQLAlchemy 2.1 cannot give it one
    # tuple type; callers read rows by attribute name.
    return cast("Select[Any]", query)


def _score_status(row: Any, job_hashes: dict[bool, str]) -> ScoreStatus:
    if row.cv_status in _REVIEW:
        return ScoreStatus.NEEDS_MANUAL_REVIEW
    has_score = row.stored_status == "scored"
    if row.cv_status in PROCESSING_CV_STATUSES or row.stored_status is None:
        return ScoreStatus.RESCORING if has_score else ScoreStatus.PENDING
    if row.model_version != row.active_model_version:
        return ScoreStatus.RESCORING if has_score else ScoreStatus.PENDING
    compact = row.compact
    if compact not in job_hashes:
        job_embedding = (
            row.job_embedding_hash if compact else embedding_values(row.legacy_job_embedding)
        )
        job_hashes[compact] = scoring_digest(job_fields(row.Job), job_embedding)
    embedding = (
        row.candidate_embedding_hash
        if compact
        else embedding_values(row.legacy_candidate_embedding)
    )
    if (
        ranking_inputs_hash(
            row.Candidate, row.cv_status, job_hashes[compact], embedding, compact=compact
        )
        != row.inputs_hash
    ):
        return ScoreStatus.RESCORING if has_score else ScoreStatus.PENDING
    return ScoreStatus.SCORED if has_score else ScoreStatus.NEEDS_MANUAL_REVIEW


def _summary(row: Any, status: ScoreStatus) -> dict[str, Any]:
    visible = status in (ScoreStatus.SCORED, ScoreStatus.RESCORING)
    return {
        "status": status,
        "score": row.score if visible else None,
        "band": row.band if visible else None,
        "model_version": row.model_version if visible else None,
        "computed_at": row.computed_at if visible else None,
    }


def get_score_detail(
    db: Session, org_id: uuid.UUID, application_id: uuid.UUID
) -> ScoreResponse | None:
    query = _outcomes(org_id, ApplicationScore.id, ApplicationScore.explanation).where(
        Application.id == application_id
    )
    row = db.execute(query).one_or_none()
    if row is None:
        return None
    status = _score_status(row, {})
    visible = status in (ScoreStatus.SCORED, ScoreStatus.RESCORING)
    return ScoreResponse.model_validate(
        {
            **_summary(row, status),
            "id": row.id if visible else None,
            "application_id": row.application_id,
            "explanation": row.explanation if visible else None,
        }
    )


def compare_job_applications(
    db: Session, job: Job, application_ids: list[uuid.UUID]
) -> ApplicationComparison:
    rows = db.execute(
        _outcomes(job.org_id, ApplicationScore.explanation).where(
            Application.job_id == job.id, Application.id.in_(application_ids)
        )
    ).all()
    if len(rows) != len(application_ids):
        raise HTTPException(404, "An application was not found for this job.")

    by_id = {row.application_id: row for row in rows}
    job_hashes: dict[bool, str] = {}
    items = []
    for application_id in application_ids:
        row = by_id[application_id]
        skills, years = redacted_qualifications(row.Candidate)
        summary = _summary(row, _score_status(row, job_hashes))
        explanation = row.explanation if summary["score"] is not None else None
        items.append(
            ComparedApplication.model_validate(
                {
                    **summary,
                    "application_id": application_id,
                    "skills": skills,
                    "experience_years": years,
                    # The schema keeps only the component code and numeric values.
                    "components": explanation.get("components", []) if explanation else [],
                }
            )
        )
    return ApplicationComparison(items=items, advisory_note=TEMPLATES["advisory"])


def _score_order(
    score: float,
    applied_at: datetime,
    application_id: uuid.UUID,
    sort_order: SortOrder = SortOrder.DESC,
) -> tuple[float, datetime, int]:
    # Higher scores and newer applications come first; ties use ascending UUID.
    return (score if sort_order == SortOrder.DESC else -score, applied_at, -application_id.int)


def get_decision_snapshot(
    db: Session, application: Application
) -> tuple[float | None, int | None, str | None]:
    """Read the score and unfiltered job rank together before moving the application."""
    outcomes = db.execute(
        _outcomes(application.org_id, Application.applied_at).where(
            Application.job_id == application.job_id,
            or_(Application.id == application.id, ApplicationScore.score.is_not(None)),
        )
    ).all()
    row = next((row for row in outcomes if row.application_id == application.id), None)
    if row is None:
        return None, None, None
    if row.stored_status is None:
        # Keep the B-10 score snapshot for legacy applications, which B-19 does not rank.
        legacy = db.scalars(
            select(Score)
            .where(Score.org_id == application.org_id, Score.application_id == application.id)
            .order_by(Score.calculated_at.desc(), Score.id)
            .limit(1)
        ).first()
        return (legacy.overall_score, None, legacy.model_version) if legacy else (None, None, None)

    job_hashes: dict[bool, str] = {}
    score_status = _score_status(row, job_hashes)
    if score_status == ScoreStatus.RESCORING:
        return row.score, None, row.model_version
    if score_status != ScoreStatus.SCORED:
        return None, None, None

    order = _score_order(row.score, row.applied_at, row.application_id)
    rank = 1 + sum(
        other.score is not None
        and _score_order(other.score, other.applied_at, other.application_id) > order
        and _score_status(other, job_hashes) == ScoreStatus.SCORED
        for other in outcomes
    )
    return row.score, rank, row.model_version


def list_ranked_candidates(
    db: Session,
    job: Job,
    *,
    stage_id: uuid.UUID | None,
    min_score: float | None,
    required_skill: str | None,
    min_experience_years: float | None,
    sort_by: RankingSort,
    sort_order: SortOrder,
    group_pages: dict[str, int],
    per_page: int,
    human_only_assessment: bool | None = None,
    shortlist_only: bool = False,
) -> RankedCandidatesResponse:
    query = _outcomes(
        job.org_id,
        Application.candidate_id,
        Application.stage_id,
        PipelineStage.name.label("stage_name"),
        Application.applied_at,
        Application.human_only_assessment,
        Application.human_only_recorded_by,
        Application.human_only_recorded_at,
        ApplicationScore.explanation["experience"]["candidate_years"]
        .as_float()
        .label("experience_years"),
        ApplicationScore.explanation["matched_skills"].label("matched_skills"),
    ).where(Application.job_id == job.id)
    if stage_id is not None:
        query = query.where(Application.stage_id == stage_id)
    if human_only_assessment is not None:
        query = query.where(Application.human_only_assessment == human_only_assessment)
    if shortlist_only:
        query = query.where(shortlisted_application())

    # Source inputs and scores come from one snapshot before grouping and pagination.
    groups: dict[str, list[dict[str, Any]]] = {
        "ranked": [],
        "needs_manual_review": [],
        "unranked": [],
    }
    has_fit_filter = any(v is not None for v in (min_score, required_skill, min_experience_years))
    skill = normalize_skill(required_skill) if required_skill is not None else None
    job_hashes: dict[bool, str] = {}
    for row in db.execute(query):
        status = _score_status(row, job_hashes)
        if has_fit_filter and status != ScoreStatus.SCORED:
            continue
        if min_score is not None and row.score < min_score:
            continue
        if min_experience_years is not None and (
            row.experience_years is None or row.experience_years < min_experience_years
        ):
            continue
        if skill is not None and (
            not skill
            or not any(
                match["requirement"] == "required" and normalize_skill(match["skill"]) == skill
                for match in (row.matched_skills or [])
            )
        ):
            continue
        group = {
            ScoreStatus.SCORED: "ranked",
            ScoreStatus.NEEDS_MANUAL_REVIEW: "needs_manual_review",
        }.get(status, "unranked")
        summary = _summary(row, status)
        groups[group].append(
            {
                **summary,
                "application_id": row.application_id,
                "candidate_id": row.candidate_id,
                "full_name": row.Candidate.full_name,
                "stage_id": row.stage_id,
                "stage_name": row.stage_name,
                "cv_status": row.cv_status,
                "applied_at": row.applied_at,
                "human_only_assessment": row.human_only_assessment,
                "human_only_recorded_by": row.human_only_recorded_by,
                "human_only_recorded_at": row.human_only_recorded_at,
                "experience_years": row.experience_years if summary["score"] is not None else None,
            }
        )

    pages = {}
    for name, rows in groups.items():
        page = group_pages[name]
        start = (page - 1) * per_page
        if name == "ranked" and sort_by == RankingSort.SCORE:
            rows.sort(
                key=lambda row: _score_order(
                    row["score"], row["applied_at"], row["application_id"], sort_order
                ),
                reverse=True,
            )
        else:
            rows.sort(key=itemgetter("application_id"))
            rows.sort(
                key=itemgetter("applied_at"),
                reverse=sort_by == RankingSort.SCORE or sort_order == SortOrder.DESC,
            )
        pages[name] = RankedCandidatesPage(
            items=[RankedCandidate.model_validate(row) for row in rows[start : start + per_page]],
            pagination=PaginationMeta.build(page, per_page, len(rows)),
        )
    return RankedCandidatesResponse(
        ranked=pages["ranked"],
        needs_manual_review=pages["needs_manual_review"],
        unranked=pages["unranked"],
        advisory_note=TEMPLATES["advisory"],
    )
