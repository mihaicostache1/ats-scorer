"""Build a tenant-scoped export from stored candidate and application history."""

import uuid

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.application import Application
from app.models.application_score import ApplicationScore
from app.models.application_stage_history import ApplicationStageHistory
from app.models.candidate import Candidate
from app.models.candidate_retention_extension import CandidateRetentionExtension
from app.models.consent_record import ConsentRecord
from app.models.cv_document import CvDocument
from app.models.decision_event import DecisionEvent
from app.models.score import Score
from app.schemas.application import ApplicationResponse, StageHistoryResponse
from app.schemas.candidate_export import (
    ApplicationScoreExport,
    CandidateApplicationExport,
    CandidateConsentExport,
    CandidateDocumentExport,
    CandidateExport,
    CandidateExportProfile,
    CandidateExtensionExport,
    LegacyScoreExport,
)
from app.schemas.decision_event import DecisionEventExport


def build_candidate_export(
    db: Session, org_id: uuid.UUID, candidate_id: uuid.UUID
) -> CandidateExport:
    candidate = db.scalar(
        select(Candidate)
        .where(Candidate.org_id == org_id, Candidate.id == candidate_id)
        .with_for_update(read=True)
    )
    if candidate is None:
        raise HTTPException(404, "Candidate was not found.")

    applications = {
        row.id: CandidateApplicationExport(
            **ApplicationResponse.model_validate(row).model_dump(),
            closed_at=row.closed_at,
            stage_history=[],
            scores=[],
            legacy_scores=[],
            decision_events=[],
        )
        for row in db.scalars(
            select(Application)
            .where(Application.org_id == org_id, Application.candidate_id == candidate_id)
            .order_by(Application.applied_at, Application.id)
            .with_for_update(read=True)
        )
    }
    if applications:
        for history in db.scalars(
            select(ApplicationStageHistory)
            .where(
                ApplicationStageHistory.org_id == org_id,
                ApplicationStageHistory.application_id.in_(applications),
            )
            .order_by(ApplicationStageHistory.moved_at, ApplicationStageHistory.id)
        ):
            applications[history.application_id].stage_history.append(
                StageHistoryResponse.model_validate(history)
            )
        for score in db.scalars(
            select(ApplicationScore)
            .where(
                ApplicationScore.org_id == org_id, ApplicationScore.application_id.in_(applications)
            )
            .order_by(ApplicationScore.computed_at, ApplicationScore.id)
        ):
            applications[score.application_id].scores.append(
                ApplicationScoreExport.model_validate(score)
            )
        for legacy in db.scalars(
            select(Score)
            .where(
                Score.org_id == org_id,
                Score.candidate_id == candidate_id,
                Score.application_id.in_(applications),
            )
            .order_by(Score.calculated_at, Score.id)
        ):
            applications[legacy.application_id].legacy_scores.append(
                LegacyScoreExport.model_validate(legacy)
            )
        for event in db.scalars(
            select(DecisionEvent)
            .where(DecisionEvent.org_id == org_id, DecisionEvent.application_id.in_(applications))
            .order_by(DecisionEvent.occurred_at, DecisionEvent.id)
        ):
            applications[event.application_id].decision_events.append(
                DecisionEventExport.model_validate(event, from_attributes=True)
            )

    documents = db.scalars(
        select(CvDocument)
        .where(CvDocument.org_id == org_id, CvDocument.candidate_id == candidate_id)
        .order_by(CvDocument.created_at, CvDocument.id)
    )
    consent = db.scalars(
        select(ConsentRecord)
        .where(ConsentRecord.org_id == org_id, ConsentRecord.candidate_id == candidate_id)
        .order_by(ConsentRecord.granted_at, ConsentRecord.id)
    )
    extensions = db.scalars(
        select(CandidateRetentionExtension)
        .where(
            CandidateRetentionExtension.org_id == org_id,
            CandidateRetentionExtension.candidate_id == candidate_id,
        )
        .order_by(CandidateRetentionExtension.retain_until, CandidateRetentionExtension.id)
    )
    return CandidateExport(
        profile=CandidateExportProfile.model_validate(candidate),
        parsed_data=candidate.parsed_data,
        parsed_data_original=candidate.parsed_data_original,
        applications=list(applications.values()),
        cv_documents=[CandidateDocumentExport.model_validate(row) for row in documents],
        consent_records=[CandidateConsentExport.model_validate(row) for row in consent],
        retention_extensions=[CandidateExtensionExport.model_validate(row) for row in extensions],
    )
