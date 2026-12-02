"""Tenant-scoped decision event exports."""

import hmac
import uuid

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.dependencies import get_tenant_db
from app.core.rate_limit import RATE_LIMIT_RESPONSES, limit_export
from app.models.decision_event import DecisionEvent
from app.models.user import User
from app.schemas.decision_event import DecisionEventExport, PaginatedDecisionEvents
from app.schemas.pagination import PaginationMeta
from app.services.audit_service import log_audit_event
from app.services.pipeline_service import REJECTION_REASONS

router = APIRouter(prefix="/analytics", tags=["Analytics"])


def _pseudonym(org_id: uuid.UUID, entity: str, raw_id: uuid.UUID) -> uuid.UUID:
    message = f"decision-event-export:v1:{org_id}:{entity}:{raw_id}".encode()
    digest = hmac.digest(settings.SECRET_KEY.encode(), message, "sha256")
    return uuid.UUID(bytes=digest[:16], version=4)


@router.get(
    "/decision-events",
    summary="Export decision events",
    operation_id="exportDecisionEvents",
    responses=RATE_LIMIT_RESPONSES,
)
def export_decision_events(
    request: Request,
    response: Response,
    page: int = Query(1, ge=1),
    per_page: int = Query(100, ge=1, le=100),
    admin: User = Depends(limit_export),
    db: Session = Depends(get_tenant_db),
) -> PaginatedDecisionEvents:
    tenant = DecisionEvent.org_id == admin.org_id
    total = db.scalar(select(func.count(DecisionEvent.id)).where(tenant)) or 0
    events = db.scalars(
        select(DecisionEvent)
        .where(tenant)
        .order_by(DecisionEvent.occurred_at.desc(), DecisionEvent.id)
        .offset((page - 1) * per_page)
        .limit(per_page)
    )
    items = [
        DecisionEventExport(
            id=_pseudonym(admin.org_id, "event", event.id),
            application_id=_pseudonym(admin.org_id, "application", event.application_id),
            job_id=_pseudonym(admin.org_id, "job", event.job_id),
            from_stage_id=_pseudonym(admin.org_id, "stage", event.from_stage_id),
            to_stage_id=_pseudonym(admin.org_id, "stage", event.to_stage_id),
            reason_code=event.reason_code if event.reason_code in REJECTION_REASONS else None,
            score=event.score,
            rank=event.rank,
            model_version=event.model_version,
            occurred_at=event.occurred_at,
        )
        for event in events
    ]
    export = PaginatedDecisionEvents(
        items=items, pagination=PaginationMeta.build(page, per_page, total)
    )
    log_audit_event(
        db,
        admin.org_id,
        action="export_decision_events",
        target_entity="decision_event",
        user_id=admin.id,
        details={"page": page, "per_page": per_page, "event_count": len(items)},
        request=request,
    )
    db.commit()
    response.headers["Cache-Control"] = "no-store"
    return export
