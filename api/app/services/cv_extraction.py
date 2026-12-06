"""The CV text extraction job run by the Arq worker.

Status flow: queued -> extracting -> extracted -> parsed/needs_review, or failed.

A failure the file itself causes (damaged, password-protected, no text) is final at
once. A failure that may pass (a timeout, an unexpected error) puts the document back
to ``queued`` and is retried, up to ``CV_EXTRACTION_MAX_TRIES`` attempts.
"""

import asyncio
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, cast

from arq import Retry
from ats_scoring.parsed_cv import ParsedCV
from sqlalchemy import or_
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import settings
from app.core.logging import logger
from app.db.session import SessionLocal
from app.models.candidate import Candidate
from app.models.cv_document import CvDocument
from app.schemas.cv_document import CvStatus
from app.services.cv_parser import ParserUnavailableError, needs_review
from app.services.cv_sandbox import extract_pdf, parse_text
from app.services.embedding_inputs import (
    invalidate_embedding,
    profile_name,
    remember_candidate_names,
)
from app.services.pdf_text import ExtractionResult, PdfExtractionError
from app.services.storage import Storage, StorageError, StorageLimitError, get_storage

# Statuses a job may pick up. ``extracting`` is included so that a job interrupted by
# a worker restart is processed again when Arq re-runs it.
_CLAIMABLE = (CvStatus.QUEUED.value, CvStatus.EXTRACTING.value, CvStatus.EXTRACTED.value)


@dataclass(frozen=True)
class _ClaimedDocument:
    storage_key: str
    extracted_text: str | None


class _TransientError(Exception):
    """A failure worth retrying."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def _claim(sessions: sessionmaker[Session], document_id: uuid.UUID) -> _ClaimedDocument | None:
    """Claim extraction or resume saved text. Return None for a missing/finished document."""
    with sessions() as db:
        document = (
            db.query(CvDocument).filter(CvDocument.id == document_id).with_for_update().first()
        )
        if document is None or document.status not in _CLAIMABLE:
            return None
        document.status = (
            CvStatus.EXTRACTED.value if document.extracted_text else CvStatus.EXTRACTING.value
        )
        document.attempts += 1
        claimed = _ClaimedDocument(document.storage_key, document.extracted_text)
        db.commit()
        return claimed


def _finish(sessions: sessionmaker[Session], document_id: uuid.UUID, **values: Any) -> bool:
    """Write the outcome of an attempt. Returns False if the document no longer exists."""
    with sessions() as db:
        updated = (
            db.query(CvDocument)
            .filter(
                CvDocument.id == document_id,
                CvDocument.status.in_((CvStatus.EXTRACTING.value, CvStatus.EXTRACTED.value)),
            )
            .update(cast(dict[Any, Any], values), synchronize_session=False)
        )
        db.commit()
        return bool(updated)


def _mark_extracted(
    sessions: sessionmaker[Session], document_id: uuid.UUID, result: ExtractionResult
) -> bool:
    return _finish(
        sessions,
        document_id,
        status=CvStatus.EXTRACTED.value,
        extracted_text=result.text,
        page_count=result.page_count,
        ocr_used=result.ocr_used,
        error_code=None,
        error_message=None,
        processed_at=None,
    )


def _mark_failed(
    sessions: sessionmaker[Session], document_id: uuid.UUID, code: str, message: str
) -> bool:
    return _finish(
        sessions,
        document_id,
        status=CvStatus.FAILED.value,
        error_code=code,
        error_message=message,
        processed_at=datetime.now(UTC),
    )


def _mark_parsed(sessions: sessionmaker[Session], document_id: uuid.UUID, parsed: ParsedCV) -> str:
    # Validate before either JSONB value or the terminal status can be committed.
    data = ParsedCV.model_validate(parsed.model_dump(mode="json")).model_dump(mode="json")
    status = (
        CvStatus.NEEDS_REVIEW.value
        if needs_review(parsed, settings.CV_REVIEW_CONFIDENCE_THRESHOLD)
        else CvStatus.PARSED.value
    )
    with sessions() as db:
        # Candidate deletion cascades to documents, so acquire its lock first.
        candidate = (
            db.query(Candidate)
            .join(CvDocument, CvDocument.candidate_id == Candidate.id)
            .filter(
                CvDocument.id == document_id,
                CvDocument.status == CvStatus.EXTRACTED.value,
                CvDocument.org_id == Candidate.org_id,
            )
            .with_for_update(of=Candidate)
            .first()
        )
        if candidate is None:
            return "skipped"
        document = (
            db.query(CvDocument)
            .filter(CvDocument.id == document_id, CvDocument.status == CvStatus.EXTRACTED.value)
            .with_for_update()
            .first()
        )
        if document is None:
            return "skipped"
        # Keep the most recent saved parse. Unfinished and failed uploads have no output.
        latest = (
            db.query(CvDocument.id)
            .filter(CvDocument.candidate_id == candidate.id, CvDocument.org_id == candidate.org_id)
            .filter(
                or_(
                    CvDocument.id == document.id,
                    CvDocument.status.in_((CvStatus.PARSED.value, CvStatus.NEEDS_REVIEW.value)),
                )
            )
            .order_by(CvDocument.created_at.desc(), CvDocument.id.desc())
            .first()
        )
        if latest is not None and latest[0] == document.id:
            previous_names = (
                profile_name(candidate.parsed_data),
                profile_name(candidate.parsed_data_original),
            )
            if any(name and name != parsed.contact.name for name in previous_names):
                remember_candidate_names(candidate)
            candidate.parsed_data = data
            candidate.parsed_data_original = parsed.model_dump(mode="json")
            candidate.raw_text = document.extracted_text
            candidate.parsed_profile_reviewed_by = None
            candidate.parsed_profile_reviewed_at = None
            candidate.embedding_ready = status == CvStatus.PARSED.value
            invalidate_embedding(candidate)
        document.status = status
        document.error_code = None
        document.error_message = None
        document.processed_at = datetime.now(UTC)
        db.commit()
    return status


def _mark_for_retry(
    sessions: sessionmaker[Session], document_id: uuid.UUID, code: str, message: str
) -> bool:
    return _finish(
        sessions,
        document_id,
        status=CvStatus.QUEUED.value,
        error_code=code,
        error_message=message,
        processed_at=None,
    )


async def _extract(storage: Storage, storage_key: str) -> ExtractionResult:
    """Read the file and extract its text, with a time limit."""
    try:
        data = await asyncio.to_thread(
            storage.read, storage_key, max_bytes=settings.MAX_CV_SIZE_BYTES
        )
    except StorageLimitError:
        raise PdfExtractionError(
            "input_too_large", "The stored PDF exceeds the CV size limit."
        ) from None
    except StorageError as exc:
        raise PdfExtractionError(
            "file_missing", "The uploaded file could not be found in storage."
        ) from exc

    timeout = settings.CV_EXTRACTION_TIMEOUT_SECONDS
    try:
        return await extract_pdf(data)
    except TimeoutError as exc:
        raise _TransientError(
            "timeout", f"Text extraction took longer than {timeout:g} seconds."
        ) from exc


async def extract_cv_text(ctx: dict[str, Any], cv_document_id: str) -> str:
    """Arq job: extract text and structured data for one CV document.

    Returns the document's resulting status, or ``skipped`` when there was nothing to
    do. Raises ``arq.Retry`` when the attempt failed for a reason that may pass.
    ``ctx`` may carry ``sessions`` and ``storage`` to replace the defaults.
    """
    sessions: sessionmaker[Session] = ctx.get("sessions") or SessionLocal
    storage: Storage = ctx.get("storage") or get_storage()
    job_try: int = ctx.get("job_try", 1)
    document_id = uuid.UUID(cv_document_id)

    try:
        claimed = _claim(sessions, document_id)
        if claimed is None:
            logger.info("Skipping cv_document=%s: missing or already processed", document_id)
            return "skipped"

        text = claimed.extracted_text
        if not text:
            try:
                result = await _extract(storage, claimed.storage_key)
            except PdfExtractionError as exc:
                logger.warning("cv_document=%s failed: %s", document_id, exc.code)
                found = _mark_failed(sessions, document_id, exc.code, exc.message)
                return CvStatus.FAILED.value if found else "skipped"
            if not _mark_extracted(sessions, document_id, result):
                return "skipped"
            text = result.text
            logger.info(
                "cv_document=%s extracted: pages=%s ocr_pages=%s chars=%s",
                document_id,
                result.page_count,
                result.ocr_pages,
                len(text),
            )
        try:
            parsed = await parse_text(text)
        except TimeoutError as exc:
            raise _TransientError("parsing_timeout", "Structured CV extraction timed out.") from exc
        except ParserUnavailableError:
            found = _mark_failed(
                sessions, document_id, "parser_unavailable", "The CV parser model is not installed."
            )
            return CvStatus.FAILED.value if found else "skipped"
        except PdfExtractionError as exc:
            found = _mark_failed(sessions, document_id, exc.code, exc.message)
            return CvStatus.FAILED.value if found else "skipped"
        return _mark_parsed(sessions, document_id, parsed)

    except Exception as exc:
        if isinstance(exc, _TransientError):
            code, message = exc.code, exc.message
        else:
            logger.exception("Unexpected error extracting cv_document=%s", document_id)
            code, message = "internal_error", "An unexpected error occurred during CV processing."

        final = job_try >= settings.CV_EXTRACTION_MAX_TRIES
        try:
            if final:
                message = f"{message} Gave up after {job_try} attempts."
                _mark_failed(sessions, document_id, code, message)
            else:
                _mark_for_retry(sessions, document_id, code, message)
        except Exception:
            # The database itself may be the problem; the retry below still happens.
            logger.exception("Could not record the outcome for cv_document=%s", document_id)

        if final:
            logger.error("cv_document=%s failed after %s attempts: %s", document_id, job_try, code)
            return CvStatus.FAILED.value
        # Wait longer before each further attempt.
        raise Retry(defer=settings.CV_EXTRACTION_RETRY_DELAY_SECONDS * job_try) from None
