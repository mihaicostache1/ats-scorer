"""Candidate API endpoints."""

import uuid
from typing import Any

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.core.dependencies import (
    get_current_admin,
    get_current_recruiter_or_admin,
    get_current_user,
    get_tenant_db,
)
from app.core.rate_limit import RATE_LIMIT_RESPONSES, limit_delete, limit_export
from app.models.candidate import Candidate
from app.models.user import User
from app.schemas.candidate import (
    CandidateDeletionResponse,
    CandidateResponse,
    CandidateSortField,
    CreateCandidateRequest,
    DeletionStatus,
    PaginatedCandidatesResponse,
    ParsedProfileResponse,
    SimilarCandidate,
    UpdateCandidateRequest,
)
from app.schemas.candidate_export import CandidateExport
from app.schemas.job import SortOrder
from app.schemas.pagination import PaginationMeta
from app.services.audit_service import log_audit_event
from app.services.candidate_deletion import get_candidate_deletion, request_candidate_deletion
from app.services.candidate_export import build_candidate_export
from app.services.candidate_similarity import find_similar_candidates
from app.services.duplicate_detection import DuplicateDetector
from app.services.embedding_inputs import (
    invalidate_embedding,
    remember_candidate_names,
    saved_candidate_input,
)
from app.services.parsed_profile_service import correct_parsed_profile

router = APIRouter(prefix="/candidates", tags=["Candidates"])

_SORT_COLUMNS = {
    CandidateSortField.CREATED_AT: Candidate.created_at,
    CandidateSortField.UPDATED_AT: Candidate.updated_at,
    CandidateSortField.FULL_NAME: Candidate.full_name,
    CandidateSortField.EMAIL: Candidate.email,
}


def _candidate_response(candidate: Candidate, detector: DuplicateDetector) -> CandidateResponse:
    response = CandidateResponse.model_validate(candidate)
    response.possible_duplicates = detector.find(candidate)
    return response


def _get_candidate_or_404(db: Session, candidate_id: uuid.UUID, *, lock: bool = False) -> Candidate:
    """Load a candidate through the tenant-scoped session; other orgs' candidates look missing."""
    query = db.query(Candidate).filter(Candidate.id == candidate_id)
    candidate = (query.with_for_update() if lock else query).first()
    if candidate is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Candidate with ID '{candidate_id}' was not found.",
        )
    return candidate


@router.get(
    "",
    response_model=PaginatedCandidatesResponse,
    summary="List candidates for the current organization",
)
def list_candidates(
    search: str | None = Query(None, max_length=255),
    page: int = Query(1, ge=1),
    per_page: int = Query(20, ge=1, le=100),
    sort_by: CandidateSortField = Query(CandidateSortField.CREATED_AT),
    sort_order: SortOrder = Query(SortOrder.DESC),
    db: Session = Depends(get_tenant_db),
    _current_user: User = Depends(get_current_user),
) -> PaginatedCandidatesResponse:
    """Return a paginated list of candidates, optionally filtered by name or email."""
    query = db.query(Candidate)

    term = search.strip() if search else ""
    if term:
        query = query.filter(
            or_(
                Candidate.full_name.icontains(term, autoescape=True),
                Candidate.email.icontains(term, autoescape=True),
            )
        )

    total = query.count()

    column = _SORT_COLUMNS[sort_by]
    ordering = column.asc() if sort_order == SortOrder.ASC else column.desc()
    # Candidate.id breaks ties so pages stay stable when the sort column has duplicates.
    items = (
        query.order_by(ordering, Candidate.id).offset((page - 1) * per_page).limit(per_page).all()
    )
    detector = DuplicateDetector(db, _current_user.org_id)

    return PaginatedCandidatesResponse(
        items=[_candidate_response(item, detector) for item in items],
        pagination=PaginationMeta.build(page=page, per_page=per_page, total_items=total),
    )


@router.post(
    "",
    response_model=CandidateResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Add a candidate",
)
def create_candidate(
    payload: CreateCandidateRequest,
    request: Request,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_recruiter_or_admin),
) -> CandidateResponse:
    """Add a candidate to the current organization. Admin or recruiter only."""
    candidate = Candidate(
        id=uuid.uuid4(),
        org_id=current_user.org_id,
        **payload.model_dump(),
    )
    db.add(candidate)
    # Audit details carry no personal data: the audit log outlives a deleted candidate.
    log_audit_event(
        db=db,
        org_id=candidate.org_id,
        action="create_candidate",
        target_entity="candidate",
        target_id=candidate.id,
        user_id=current_user.id,
        details={"consent_given": candidate.consent_given_at is not None},
        request=request,
    )
    db.commit()
    db.refresh(candidate)
    return _candidate_response(candidate, DuplicateDetector(db, candidate.org_id))


@router.get(
    "/{id}",
    response_model=CandidateResponse,
    summary="Get a candidate",
)
def get_candidate(
    id: uuid.UUID,
    db: Session = Depends(get_tenant_db),
    _current_user: User = Depends(get_current_user),
) -> CandidateResponse:
    """Return a single candidate from the current organization."""
    candidate = _get_candidate_or_404(db, id)
    return _candidate_response(candidate, DuplicateDetector(db, candidate.org_id))


@router.get(
    "/{id}/similar",
    summary="Find similar candidates in this organization",
    operation_id="listSimilarCandidates",
)
def list_similar_candidates(
    id: uuid.UUID,
    limit: int = Query(10, ge=1, le=50),
    db: Session = Depends(get_tenant_db),
    _current_user: User = Depends(get_current_recruiter_or_admin),
) -> list[SimilarCandidate]:
    return find_similar_candidates(db, _get_candidate_or_404(db, id), limit)


@router.patch(
    "/{id}",
    response_model=CandidateResponse,
    summary="Update a candidate",
)
def update_candidate(
    id: uuid.UUID,
    payload: UpdateCandidateRequest,
    request: Request,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_recruiter_or_admin),
) -> CandidateResponse:
    """Partially update a candidate. Admin or recruiter only."""
    fields = payload.model_dump(exclude_unset=True)
    # Serialize name history changes with CV parsing and recruiter corrections.
    candidate = _get_candidate_or_404(db, id, lock="full_name" in fields)

    changes = {
        field: value for field, value in fields.items() if getattr(candidate, field) != value
    }
    if not changes:
        return _candidate_response(candidate, DuplicateDetector(db, candidate.org_id))

    before = None
    if "full_name" in changes:
        before = saved_candidate_input(candidate) if candidate.embedding_ready else None
        remember_candidate_names(candidate)
    for field, value in changes.items():
        setattr(candidate, field, value)
    if before is not None and before != saved_candidate_input(candidate):
        invalidate_embedding(candidate)
    log_audit_event(
        db=db,
        org_id=candidate.org_id,
        action="update_candidate",
        target_entity="candidate",
        target_id=candidate.id,
        user_id=current_user.id,
        details={"changed_fields": sorted(changes)},
        request=request,
    )
    db.commit()
    db.refresh(candidate)
    return _candidate_response(candidate, DuplicateDetector(db, candidate.org_id))


@router.patch(
    "/{id}/parsed-profile",
    response_model=ParsedProfileResponse,
    summary="Correct a candidate's parsed profile",
)
def update_parsed_profile(
    id: uuid.UUID,
    request: Request,
    payload: dict[str, Any] = Body(...),
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_recruiter_or_admin),
) -> ParsedProfileResponse:
    """Merge corrections, validate L-10, and record the authenticated reviewer."""
    candidate = _get_candidate_or_404(db, id)
    return correct_parsed_profile(db, candidate, payload, current_user, request)


@router.delete(
    "/{id}",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=CandidateDeletionResponse,
    responses={
        204: {"description": "Candidate data and files have been removed."},
        **RATE_LIMIT_RESPONSES,
    },
    summary="Permanently delete a candidate",
)
def delete_candidate(
    id: uuid.UUID,
    request: Request,
    response: Response,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(limit_delete),
) -> CandidateDeletionResponse | Response:
    """Remove candidate records and schedule any remaining file cleanup. Admin only."""
    receipt = request_candidate_deletion(
        db, current_user.org_id, id, actor_id=current_user.id, request=request
    )
    if receipt is None:
        raise HTTPException(404, "Candidate was not found.")
    db.commit()
    if receipt.status == DeletionStatus.COMPLETED:
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    response.headers["Location"] = request.url_for("get_candidate_deletion_status", id=id).path
    return CandidateDeletionResponse.model_validate(receipt)


@router.get(
    "/{id}/export",
    summary="Export a candidate's records as JSON",
    operation_id="exportCandidate",
    responses=RATE_LIMIT_RESPONSES,
)
def export_candidate(
    id: uuid.UUID,
    request: Request,
    response: Response,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(limit_export),
) -> CandidateExport:
    bundle = build_candidate_export(db, current_user.org_id, id)
    log_audit_event(
        db,
        current_user.org_id,
        action="export_candidate",
        target_entity="candidate",
        target_id=id,
        user_id=current_user.id,
        request=request,
    )
    db.commit()
    response.headers["Content-Disposition"] = f'attachment; filename="candidate-{id}.json"'
    return bundle


@router.get(
    "/{id}/deletion",
    summary="Get candidate deletion status",
    operation_id="getCandidateDeletionStatus",
)
def get_candidate_deletion_status(
    id: uuid.UUID,
    db: Session = Depends(get_tenant_db),
    current_user: User = Depends(get_current_admin),
) -> CandidateDeletionResponse:
    receipt = get_candidate_deletion(db, current_user.org_id, id)
    if receipt is None:
        raise HTTPException(404, "Candidate deletion was not found.")
    return CandidateDeletionResponse.model_validate(receipt)
