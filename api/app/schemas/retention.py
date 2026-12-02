"""Organization retention policy and review requests."""

import uuid
from datetime import date, datetime
from typing import Annotated, Literal, Self

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.models.organization import MAX_RETENTION_MONTHS
from app.schemas.candidate import CandidateDeletionResponse
from app.schemas.pagination import PaginationMeta

DEFAULT_REVIEW_DAYS = 30
MAX_REVIEW_DAYS = 3650
MAX_BULK_CANDIDATES = 100

RetentionMonths = Annotated[int, Field(strict=True, ge=0, le=MAX_RETENTION_MONTHS)]


class OrganizationRetention(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    retention_months: RetentionMonths
    auto_purge_enabled: bool


class UpdateOrganizationRetention(BaseModel):
    retention_months: RetentionMonths | None = None
    auto_purge_enabled: Annotated[bool, Field(strict=True)] | None = None

    @model_validator(mode="after")
    def _has_setting(self) -> Self:
        if self.retention_months is None and self.auto_purge_enabled is None:
            raise ValueError("Provide at least one retention setting.")
        return self


class RetentionDeadline(BaseModel):
    candidate_id: uuid.UUID
    deletion_due_at: datetime


class RetentionPurgeItem(RetentionDeadline):
    outcome: Literal["due", "deleted", "skipped"]
    deletion_receipt_id: uuid.UUID | None = None


class RetentionPurgeReportResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    run_date: date
    cutoff_at: datetime
    dry_run: bool
    items: list[RetentionPurgeItem]
    created_at: datetime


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
