"""Admin-only organization policy and candidate retention review."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.dependencies import get_current_admin, get_tenant_db
from app.core.rate_limit import RATE_LIMIT_RESPONSES, limit_delete
from app.models.candidate_deletion import CandidateDeletion
from app.models.candidate_retention_extension import CandidateRetentionExtension
from app.models.retention_purge_report import RetentionPurgeReport
from app.models.user import User
from app.schemas.candidate import CandidateDeletionResponse
from app.schemas.retention import (
    DEFAULT_REVIEW_DAYS,
    MAX_REVIEW_DAYS,
    BulkRetentionExtensionRequest,
    BulkRetentionRequest,
    OrganizationRetention,
    RetentionDeletion,
    RetentionExtension,
    RetentionPurgeReportResponse,
    RetentionReview,
    UpdateOrganizationRetention,
)
from app.services.audit_service import log_audit_event
from app.services.candidate_deletion import request_candidate_deletion
from app.services.candidate_retention import (
    get_retention_org,
    list_due_candidates,
    lock_reviewed_candidates,
)

router = APIRouter(tags=["Retention"])
Admin = Annotated[User, Depends(get_current_admin)]
TenantSession = Annotated[Session, Depends(get_tenant_db)]


@router.get("/orgs/current/retention", operation_id="getOrganizationRetention")
def get_organization_retention(
    request: Request, db: TenantSession, admin: Admin
) -> OrganizationRetention:
    org = get_retention_org(db, admin.org_id)
    policy = OrganizationRetention.model_validate(org)
    log_audit_event(
        db, org.id, "read_retention_policy", "organization", org.id, admin.id, request=request
    )
    db.commit()
    return policy


@router.patch("/orgs/current/retention", operation_id="updateOrganizationRetention")
def update_organization_retention(
    policy: UpdateOrganizationRetention, request: Request, db: TenantSession, admin: Admin
) -> OrganizationRetention:
    org = get_retention_org(db, admin.org_id, lock="update")
    if policy.retention_months is not None:
        previous = org.retention_months
        org.retention_months = policy.retention_months
        log_audit_event(
            db,
            org.id,
            "update_retention_policy",
            "organization",
            org.id,
            admin.id,
            details={"previous_months": previous, "retention_months": org.retention_months},
            request=request,
        )
    if (
        policy.auto_purge_enabled is not None
        and policy.auto_purge_enabled != org.auto_purge_enabled
    ):
        org.auto_purge_enabled = policy.auto_purge_enabled
        log_audit_event(
            db,
            org.id,
            "change_retention_auto_purge",
            "organization",
            org.id,
            admin.id,
            details={"enabled": org.auto_purge_enabled},
            request=request,
        )
    result = OrganizationRetention.model_validate(org)
    db.commit()
    return result


@router.get(
    "/orgs/current/retention/purge-reports/latest", operation_id="getLatestRetentionPurgeReport"
)
def get_latest_retention_purge_report(
    db: TenantSession, admin: Admin
) -> RetentionPurgeReportResponse:
    report = db.scalar(
        select(RetentionPurgeReport)
        .where(RetentionPurgeReport.org_id == admin.org_id)
        .order_by(RetentionPurgeReport.run_date.desc())
        .limit(1)
    )
    if report is None:
        raise HTTPException(404, "No retention purge report has been generated.")
    return RetentionPurgeReportResponse.model_validate(report)


@router.get("/candidates/retention/due", operation_id="listCandidatesDueForDeletion")
def list_candidates_due_for_deletion(
    request: Request,
    db: TenantSession,
    admin: Admin,
    days: int = Query(DEFAULT_REVIEW_DAYS, ge=0, le=MAX_REVIEW_DAYS),
    page: int = Query(1, ge=1),
    per_page: int = Query(20, ge=1, le=100),
) -> RetentionReview:
    org = get_retention_org(db, admin.org_id)
    review = list_due_candidates(
        db, org, now=datetime.now(UTC), days=days, page=page, per_page=per_page
    )
    log_audit_event(
        db,
        org.id,
        "list_candidates_due_for_deletion",
        "organization",
        org.id,
        admin.id,
        details={"days": days, "page": page, "count": len(review.items)},
        request=request,
    )
    db.commit()
    return review


@router.post(
    "/candidates/retention/delete",
    operation_id="bulkDeleteRetentionCandidates",
    responses=RATE_LIMIT_RESPONSES,
)
def bulk_delete_retention_candidates(
    payload: BulkRetentionRequest,
    request: Request,
    db: TenantSession,
    admin: Annotated[User, Depends(limit_delete)],
) -> list[RetentionDeletion]:
    org = get_retention_org(db, admin.org_id, lock="share")
    through = datetime.now(UTC) + timedelta(days=payload.days)
    due, missing = lock_reviewed_candidates(db, org, payload.candidate_ids, through)
    receipts: dict[uuid.UUID, CandidateDeletion] = {}
    if missing:
        # A retry can recover receipts for candidates already erased by this tenant.
        receipts = {
            receipt.candidate_id: receipt
            for receipt in db.scalars(
                select(CandidateDeletion).where(
                    CandidateDeletion.org_id == org.id,
                    CandidateDeletion.candidate_id.in_(missing),
                )
            )
        }
        if missing != receipts.keys():
            raise HTTPException(404, "A candidate was not found.")
    for candidate_id in sorted(due):
        receipt = request_candidate_deletion(
            db, org.id, candidate_id, actor_id=admin.id, request=request
        )
        assert receipt is not None  # The candidate is locked by this transaction.
        receipts[candidate_id] = receipt
    log_audit_event(
        db,
        org.id,
        "bulk_delete_retention_candidates",
        "organization",
        org.id,
        admin.id,
        details={"days": payload.days, "deleted_count": len(due)},
        request=request,
    )
    db.flush()
    result = [
        RetentionDeletion(
            candidate_id=candidate_id,
            cleanup=CandidateDeletionResponse.model_validate(receipts[candidate_id]),
            status_url=request.url_for("get_candidate_deletion_status", id=candidate_id).path,
        )
        for candidate_id in payload.candidate_ids
    ]
    db.commit()
    return result


@router.post("/candidates/retention/extend", operation_id="bulkExtendCandidateRetention")
def bulk_extend_candidate_retention(
    payload: BulkRetentionExtensionRequest, request: Request, db: TenantSession, admin: Admin
) -> list[RetentionExtension]:
    org = get_retention_org(db, admin.org_id, lock="share")
    now = datetime.now(UTC)
    if payload.retain_until <= now:
        raise HTTPException(422, "The extended retention deadline must be in the future.")
    due, missing = lock_reviewed_candidates(
        db, org, payload.candidate_ids, now + timedelta(days=payload.days)
    )
    if missing:
        raise HTTPException(404, "A candidate was not found.")
    if any(payload.retain_until <= item.deletion_due_at for item in due.values()):
        raise HTTPException(409, "The extension must move every selected deadline later.")

    latest_basis: dict[uuid.UUID, str] = {}
    for candidate_id, basis in db.execute(
        select(CandidateRetentionExtension.candidate_id, CandidateRetentionExtension.basis)
        .where(
            CandidateRetentionExtension.org_id == org.id,
            CandidateRetentionExtension.candidate_id.in_(payload.candidate_ids),
        )
        .order_by(CandidateRetentionExtension.retain_until.desc())
    ):
        latest_basis.setdefault(candidate_id, basis.casefold())
    if payload.basis.casefold() in latest_basis.values():
        raise HTTPException(409, "Each selected candidate needs a new retention basis.")

    for candidate_id in payload.candidate_ids:
        db.add(
            CandidateRetentionExtension(
                org_id=org.id,
                candidate_id=candidate_id,
                retain_until=payload.retain_until,
                basis=payload.basis,
                created_by=admin.id,
            )
        )
        log_audit_event(
            db,
            org.id,
            "extend_candidate_retention",
            "candidate",
            candidate_id,
            admin.id,
            details={
                "previous_due_at": due[candidate_id].deletion_due_at.isoformat(),
                "retain_until": payload.retain_until.isoformat(),
            },
            request=request,
        )
    db.commit()
    return [
        RetentionExtension(candidate_id=candidate_id, retain_until=payload.retain_until)
        for candidate_id in payload.candidate_ids
    ]
