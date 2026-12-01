"""Public projection of decision events for analytics exports."""

import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict

from app.schemas.pagination import PaginationMeta


class DecisionEventExport(BaseModel):
    id: uuid.UUID
    application_id: uuid.UUID
    job_id: uuid.UUID
    from_stage_id: uuid.UUID
    to_stage_id: uuid.UUID
    reason_code: str | None
    score: float | None
    rank: int | None
    model_version: str | None
    occurred_at: datetime

    model_config = ConfigDict(from_attributes=True)


class PaginatedDecisionEvents(BaseModel):
    items: list[DecisionEventExport]
    pagination: PaginationMeta
