"""Erase candidate records atomically and finish file cleanup in the worker."""

import asyncio
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi import Request
from sqlalchemy import and_, delete, func, or_, select, update
from sqlalchemy.orm import Session, sessionmaker

from app.core.logging import logger
from app.db.session import SessionLocal
from app.models.application import Application
from app.models.audit_event import AuditEvent
from app.models.candidate import Candidate
from app.models.candidate_deletion import CandidateDeletion
from app.models.consent_record import ConsentRecord
from app.models.cv_document import CvDocument
from app.schemas.candidate import DeletionStatus
from app.services.audit_service import log_audit_event
from app.services.storage import Storage, get_storage

# After reaching the last interval, the worker continues to retry hourly.
_FILE_RETRY_DELAYS_MINUTES = (1, 2, 4, 8, 16, 32, 60)
# Retain only details emitted as operational metadata by known audit actions.
_AUDIT_DETAIL_FIELDS = {
    "create_candidate": ("consent_given",),
    "update_candidate": ("changed_fields",),
    "correct_parsed_profile": ("changed_fields", "schema_version"),
    "create_application": ("job_id", "stage_id"),
    "move_application_stage": ("job_id", "from_stage_id", "to_stage_id", "has_reason"),
    "upload_cv": ("size_bytes",),
    "retry_cv": ("error_code",),
    "update_human_only_assessment": ("human_only_assessment",),
}


def get_candidate_deletion(
    db: Session, org_id: uuid.UUID, candidate_id: uuid.UUID, *, lock: bool = False
) -> CandidateDeletion | None:
    query = select(CandidateDeletion).where(
        CandidateDeletion.org_id == org_id, CandidateDeletion.candidate_id == candidate_id
    )
    return db.scalar(query.with_for_update() if lock else query)


def request_candidate_deletion(
    db: Session,
    org_id: uuid.UUID,
    candidate_id: uuid.UUID,
    *,
    actor_id: uuid.UUID | None,
    request: Request | None = None,
) -> CandidateDeletion | None:
    """Erase a tenant's candidate in a transaction. A null actor denotes a system job."""
    candidate = db.scalar(
        select(Candidate)
        .where(Candidate.org_id == org_id, Candidate.id == candidate_id)
        .with_for_update()
    )
    if candidate is None:
        receipt = get_candidate_deletion(db, org_id, candidate_id, lock=True)
        if receipt is None or receipt.status == DeletionStatus.COMPLETED:
            return None
        if receipt.status == DeletionStatus.FAILED:
            receipt.status = DeletionStatus.PENDING
            receipt.attempts = 0
            receipt.next_attempt_at = datetime.now(UTC)
        return receipt

    applications = db.scalars(
        select(Application.id).where(
            Application.org_id == org_id, Application.candidate_id == candidate_id
        )
    ).all()
    documents = db.execute(
        select(CvDocument.id, CvDocument.storage_key).where(
            CvDocument.org_id == org_id, CvDocument.candidate_id == candidate_id
        )
    ).all()
    keys = {document.storage_key for document in documents}
    if candidate.cv_file_path:
        keys.add(candidate.cv_file_path)
    receipt = CandidateDeletion(
        id=uuid.uuid4(),
        org_id=org_id,
        candidate_id=candidate_id,
        status=DeletionStatus.PENDING if keys else DeletionStatus.COMPLETED,
        storage_keys=sorted(keys),
        next_attempt_at=datetime.now(UTC) if keys else None,
    )
    db.add(receipt)

    # The consent FK detaches the candidate. Retain its hash and consent history.
    db.execute(
        update(ConsentRecord)
        .where(ConsentRecord.org_id == org_id, ConsentRecord.candidate_id == candidate_id)
        .values(ip_address=None, user_agent=None, notes=None)
    )
    # The foreign keys cascade through applications, scores, decisions and CV documents.
    db.execute(delete(Candidate).where(Candidate.org_id == org_id, Candidate.id == candidate_id))
    # Run after the cascade so any in-flight application write has already finished.
    events = db.scalars(
        select(AuditEvent).where(
            AuditEvent.org_id == org_id,
            or_(
                AuditEvent.details["candidate_id"].astext == str(candidate_id),
                and_(AuditEvent.target_entity == "candidate", AuditEvent.target_id == candidate_id),
                and_(
                    AuditEvent.target_entity == "application",
                    AuditEvent.target_id.in_(applications),
                ),
                and_(
                    AuditEvent.target_entity == "cv_document",
                    AuditEvent.target_id.in_([document.id for document in documents]),
                ),
            ),
        )
    )
    for event in events:
        # Keep the staff action traceable by the candidate pseudonym.
        event.target_entity = "candidate"
        event.target_id = candidate_id
        event.details = {
            field: event.details[field]
            for field in _AUDIT_DETAIL_FIELDS.get(event.action, ())
            if field in event.details
        }
    log_audit_event(
        db,
        org_id,
        action="delete_candidate",
        target_entity="candidate",
        target_id=candidate_id,
        user_id=actor_id,
        details={"applications_deleted": len(applications), "cv_files_scheduled": len(keys)},
        request=request,
    )
    return receipt


def _purge_due_files(sessions: sessionmaker[Session], storage: Storage) -> int:
    processed = 0
    for _ in range(20):
        with sessions.begin() as db:
            receipt = db.scalar(
                select(CandidateDeletion)
                .where(CandidateDeletion.next_attempt_at <= func.now())
                .order_by(CandidateDeletion.next_attempt_at, CandidateDeletion.id)
                .limit(1)
                .with_for_update(skip_locked=True)
            )
            if receipt is None:
                break
            receipt.attempts += 1
            remaining = []
            for key in receipt.storage_keys:
                try:
                    storage.delete(key)
                except Exception as exc:
                    logger.warning(
                        "File cleanup failed for deletion=%s attempt=%s error_type=%s",
                        receipt.id,
                        receipt.attempts,
                        type(exc).__name__,
                    )
                    remaining.append(key)
            receipt.storage_keys = remaining
            if not remaining:
                receipt.status = DeletionStatus.COMPLETED
                receipt.next_attempt_at = None
            else:
                receipt.status = DeletionStatus.RETRYING
                retry_index = min(receipt.attempts - 1, len(_FILE_RETRY_DELAYS_MINUTES) - 1)
                receipt.next_attempt_at = datetime.now(UTC) + timedelta(
                    minutes=_FILE_RETRY_DELAYS_MINUTES[retry_index]
                )
            processed += 1
    return processed


async def purge_candidate_files(ctx: dict[str, Any]) -> int:
    """Process committed work. Repeating a file deletion after a crash is safe."""
    sessions: sessionmaker[Session] = ctx.get("sessions") or SessionLocal
    storage: Storage = ctx.get("storage") or get_storage()
    return await asyncio.to_thread(_purge_due_files, sessions, storage)
