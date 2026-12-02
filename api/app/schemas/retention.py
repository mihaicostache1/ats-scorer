"""Organization retention policy and review requests."""

import uuid
from datetime import datetime
from typing import Annotated, Self

from pydantic import AwareDatetime, BaseModel, Field, StringConstraints, model_validator

from app.models.organization import MAX_RETENTION_MONTHS
from app.schemas.candidate import CandidateDeletionResponse
from app.schemas.pagination import PaginationMeta

DEFAULT_REVIEW_DAYS = 30
MAX_REVIEW_DAYS = 3650
MAX_BULK_CANDIDATES = 100


class OrganizationRetention(BaseModel):
    retention_months: int = Field(strict=True, ge=0, le=MAX_RETENTION_MONTHS)


class RetentionCandidate(BaseModel):
    candidate_id: uuid.UUID
    full_name: str
    last_application_closed_at: datetime
    deletion_due_at: datetime


class RetentionReview(BaseModel):
    items: list[RetentionCandidate]
    pagination: PaginationMeta


class BulkRetentionRequest(BaseModel):
    candidate_ids: list[uuid.UUID] = Field(min_length=1, max_length=MAX_BULK_CANDIDATES)
    days: int = Field(DEFAULT_REVIEW_DAYS, ge=0, le=MAX_REVIEW_DAYS)

    @model_validator(mode="after")
    def _unique_candidates(self) -> Self:
        if len(set(self.candidate_ids)) != len(self.candidate_ids):
            raise ValueError("Candidate IDs must be unique.")
        return self


class BulkRetentionExtensionRequest(BulkRetentionRequest):
    retain_until: AwareDatetime
    basis: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


class RetentionDeletion(BaseModel):
    candidate_id: uuid.UUID
    cleanup: CandidateDeletionResponse
    status_url: str


class RetentionExtension(BaseModel):
    candidate_id: uuid.UUID
    retain_until: datetime
