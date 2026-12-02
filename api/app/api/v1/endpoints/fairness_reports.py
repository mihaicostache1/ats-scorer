"""Admin access to an organization's imported fairness reports."""

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.dependencies import get_current_admin, get_tenant_db
from app.models.fairness_report import FairnessReport
from app.models.user import User
from app.schemas.fairness_report import FairnessReportResponse, PaginatedFairnessReports
from app.schemas.pagination import PaginationMeta

router = APIRouter(prefix="/fairness-reports", tags=["Fairness"])

_REPORTS_NEWEST_FIRST = select(FairnessReport).order_by(
    FairnessReport.report_date.desc(), FairnessReport.created_at.desc(), FairnessReport.id.desc()
)


@router.get("", operation_id="listFairnessReports")
def list_fairness_reports(
    page: int = Query(1, ge=1),
    per_page: int = Query(20, ge=1, le=100),
    _admin: User = Depends(get_current_admin),
    db: Session = Depends(get_tenant_db),
) -> PaginatedFairnessReports:
    total = db.scalar(select(func.count(FairnessReport.id))) or 0
    reports = db.scalars(_REPORTS_NEWEST_FIRST.offset((page - 1) * per_page).limit(per_page))
    return PaginatedFairnessReports(
        items=[FairnessReportResponse.model_validate(report) for report in reports],
        pagination=PaginationMeta.build(page, per_page, total),
    )


@router.get(
    "/latest", response_model=FairnessReportResponse, operation_id="getLatestFairnessReport"
)
def get_latest_fairness_report(
    _admin: User = Depends(get_current_admin),
    db: Session = Depends(get_tenant_db),
) -> FairnessReport:
    report = db.scalar(_REPORTS_NEWEST_FIRST.limit(1))
    if report is None:
        raise HTTPException(status_code=404, detail="No fairness report has been imported.")
    return report
