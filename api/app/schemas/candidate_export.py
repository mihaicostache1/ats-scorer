"""Readable snapshots of the records held about a candidate."""

import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict

from app.schemas.application import ApplicationResponse, StageHistoryResponse
from app.schemas.decision_event import DecisionEventExport


class CandidateExportProfile(BaseModel):
    id: uuid.UUID
    full_name: str
    email: str
    phone: str | None
    location: str | None
    raw_text: str | None
    protected_attributes: dict[str, Any]
    is_anonymized: bool
    consent_given_at: datetime | None
    parsed_profile_reviewed_by: uuid.UUID | None
    parsed_profile_reviewed_at: datetime | None
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class ApplicationScoreExport(BaseModel):
    id: uuid.UUID
    status: str
    score: float | None
    band: str | None
    model_version: str
    explanation: dict[str, Any] | None
    computed_at: datetime
    is_current: bool

    model_config = ConfigDict(from_attributes=True)


class LegacyScoreExport(BaseModel):
    id: uuid.UUID
    overall_score: float
    skill_overlap_score: float | None
    semantic_score: float | None
    experience_score: float | None
    title_fit_score: float | None
    model_version: str
    component_breakdown: dict[str, Any]
    calculated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class CandidateApplicationExport(ApplicationResponse):
    closed_at: datetime | None
    stage_history: list[StageHistoryResponse]
    scores: list[ApplicationScoreExport]
    legacy_scores: list[LegacyScoreExport]
    decision_events: list[DecisionEventExport]


class CandidateDocumentExport(BaseModel):
    id: uuid.UUID
    original_filename: str
    content_type: str
    size_bytes: int
    status: str
    extracted_text: str | None
    created_at: datetime
    processed_at: datetime | None

    model_config = ConfigDict(from_attributes=True)


class CandidateConsentExport(BaseModel):
    id: uuid.UUID
    candidate_email_hash: str
    consent_type: str
    status: str
    granted_at: datetime
    revoked_at: datetime | None
    ip_address: str | None
    user_agent: str | None
    notes: str | None

    model_config = ConfigDict(from_attributes=True)


class CandidateExtensionExport(BaseModel):
    retain_until: datetime
    basis: str
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class CandidateExport(BaseModel):
    profile: CandidateExportProfile
    parsed_data: dict[str, Any]
    parsed_data_original: dict[str, Any]
    applications: list[CandidateApplicationExport]
    cv_documents: list[CandidateDocumentExport]
    consent_records: list[CandidateConsentExport]
    retention_extensions: list[CandidateExtensionExport]
