"""API envelopes for imported L-24 fairness reports."""

import uuid
from datetime import date, datetime
from typing import Any

from pydantic import BaseModel, ConfigDict

from app.schemas.pagination import PaginationMeta


class FairnessReportResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    model_version: str
    report_date: date
    created_at: datetime
    report: dict[str, Any]


class PaginatedFairnessReports(BaseModel):
    items: list[FairnessReportResponse]
    pagination: PaginationMeta
