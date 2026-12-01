"""Tenant-scoped decision event exports."""

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.dependencies import get_current_admin, get_tenant_db
from app.models.decision_event import DecisionEvent
from app.models.user import User
from app.schemas.decision_event import DecisionEventExport, PaginatedDecisionEvents
from app.schemas.pagination import PaginationMeta

router = APIRouter(prefix="/analytics", tags=["Analytics"])


@router.get(
    "/decision-events", summary="Export decision events", operation_id="exportDecisionEvents"
)
def export_decision_events(
    page: int = Query(1, ge=1),
    per_page: int = Query(100, ge=1, le=100),
    db: Session = Depends(get_tenant_db),
    admin: User = Depends(get_current_admin),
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
    return PaginatedDecisionEvents(
        items=[DecisionEventExport.model_validate(event) for event in events],
        pagination=PaginationMeta.build(page, per_page, total),
    )
