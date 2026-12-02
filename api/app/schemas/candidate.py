"""Candidate schemas."""

import uuid
from datetime import datetime
from enum import StrEnum
from typing import Any, Self

from ats_scoring.parsed_cv import ParsedCV
from pydantic import (
    AwareDatetime,
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    field_validator,
    model_validator,
)

from app.schemas.duplicate import PossibleDuplicate
from app.schemas.pagination import PaginationMeta


class CandidateSortField(StrEnum):
    """Columns the candidate list can be sorted by."""

    CREATED_AT = "created_at"
    UPDATED_AT = "updated_at"
    FULL_NAME = "full_name"
    EMAIL = "email"


class CreateCandidateRequest(BaseModel):
    """Payload for adding a candidate. ``consent_given_at`` stays null until consent is recorded."""

    full_name: str = Field(..., min_length=1, max_length=255)
    email: EmailStr = Field(..., max_length=255)
    phone: str | None = Field(None, max_length=50)
    location: str | None = Field(None, max_length=255)
    consent_given_at: AwareDatetime | None = None

    @field_validator("email")
    @classmethod
    def _lowercase_email(cls, value: str) -> str:
        """Store emails in lowercase; duplicate detection supplies review-only warnings."""
        return value.lower()


class UpdateCandidateRequest(BaseModel):
    """Partial update of a candidate; omitted fields are left unchanged."""

    full_name: str | None = Field(None, min_length=1, max_length=255)
    email: EmailStr | None = Field(None, max_length=255)
    phone: str | None = Field(None, max_length=50)
    location: str | None = Field(None, max_length=255)
    consent_given_at: AwareDatetime | None = None

    @field_validator("email")
    @classmethod
    def _lowercase_email(cls, value: str | None) -> str | None:
        """Store emails in lowercase; duplicate detection supplies review-only warnings."""
        return value.lower() if value else value

    @model_validator(mode="after")
    def _reject_null_for_required_columns(self) -> Self:
        """Only phone, location and consent_given_at may be cleared with an explicit ``null``."""
        for field in self.model_fields_set - {"phone", "location", "consent_given_at"}:
            if getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null")
        return self


class CandidateResponse(BaseModel):
    """Schema for a single candidate returned in the API."""

    id: uuid.UUID
    org_id: uuid.UUID
    full_name: str
    email: str
    phone: str | None
    location: str | None
    cv_file_path: str | None
    parsed_data: dict[str, Any]
    parsed_profile_reviewed_by: uuid.UUID | None = None
    parsed_profile_reviewed_at: datetime | None = None
    consent_given_at: datetime | None
    created_at: datetime
    updated_at: datetime
    possible_duplicates: list[PossibleDuplicate] = Field(default_factory=list)

    model_config = ConfigDict(from_attributes=True)


class ParsedProfileResponse(BaseModel):
    """The validated recruiter version and server-assigned review metadata."""

    candidate_id: uuid.UUID
    parsed_data: ParsedCV
    reviewed_by: uuid.UUID
    reviewed_at: datetime
    possible_duplicates: list[PossibleDuplicate] = Field(default_factory=list)


class PaginatedCandidatesResponse(BaseModel):
    """Paginated list of candidates."""

    items: list[CandidateResponse]
    pagination: PaginationMeta


class SimilarCandidate(BaseModel):
    candidate_id: uuid.UUID
    full_name: str
    similarity: float = Field(ge=-1, le=1)
    shared_skills: list[str]


class DeletionStatus(StrEnum):
    PENDING = "pending"
    RETRYING = "retrying"
    FAILED = "failed"
    COMPLETED = "completed"


class CandidateDeletionResponse(BaseModel):
    """Status of CV cleanup after the candidate's database rows are removed."""

    id: uuid.UUID
    status: DeletionStatus
    attempts: int
    next_attempt_at: datetime | None

    model_config = ConfigDict(from_attributes=True)
