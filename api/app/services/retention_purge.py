"""Run the scheduled B-23 retention review and optionally dispatch B-21 deletions."""

import asyncio
import uuid
from datetime import UTC, datetime
from typing import Any, Literal

from arq import Retry
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.core.logging import logger
from app.db.session import SessionLocal
from app.models.organization import Organization
from app.models.retention_purge_report import RetentionPurgeReport
from app.schemas.retention import MAX_BULK_CANDIDATES, RetentionPurgeItem
from app.services.audit_service import log_audit_event
from app.services.candidate_deletion import request_candidate_deletion
from app.services.candidate_retention import list_overdue_candidates, lock_reviewed_candidates


def _report_organization(db: Session, org_id: uuid.UUID, cutoff: datetime) -> bool:
    # Serialize runs and hold the admin's policy stable through the transaction.
    org = db.scalar(
        select(Organization).where(Organization.id == org_id).with_for_update(key_share=True)
    )
    if org is None:
        return False
    run_date = cutoff.date()
    report_id = db.scalar(
        select(RetentionPurgeReport.id).where(
            RetentionPurgeReport.org_id == org_id, RetentionPurgeReport.run_date == run_date
        )
    )
    if report_id is not None:
        return False

    overdue = list_overdue_candidates(db, org, cutoff)
    dry_run = not org.auto_purge_enabled
    receipts: dict[uuid.UUID, uuid.UUID] = {}
    if not dry_run:
        candidate_ids = sorted(item.candidate_id for item in overdue)
        for offset in range(0, len(candidate_ids), MAX_BULK_CANDIDATES):
            batch = candidate_ids[offset : offset + MAX_BULK_CANDIDATES]
            due, _missing = lock_reviewed_candidates(db, org, batch, cutoff, require_all_due=False)
            for candidate_id in sorted(due):
                receipt = request_candidate_deletion(db, org_id, candidate_id, actor_id=None)
                if receipt is not None:
                    receipts[candidate_id] = receipt.id

    items = []
    for candidate in overdue:
        receipt_id = receipts.get(candidate.candidate_id)
        outcome: Literal["due", "deleted", "skipped"] = "due"
        if not dry_run:
            outcome = "deleted" if receipt_id is not None else "skipped"
        item = RetentionPurgeItem(
            candidate_id=candidate.candidate_id,
            deletion_due_at=candidate.deletion_due_at,
            outcome=outcome,
            deletion_receipt_id=receipt_id,
        )
        items.append(item.model_dump(mode="json"))

    report = RetentionPurgeReport(
        id=uuid.uuid4(),
        org_id=org_id,
        run_date=run_date,
        cutoff_at=cutoff,
        dry_run=dry_run,
        items=items,
    )
    db.add(report)
    log_audit_event(
        db,
        org_id,
        action="run_retention_purge",
        target_entity="retention_purge_report",
        target_id=report.id,
        details={
            "dry_run": dry_run,
            "due_count": len(overdue),
            "deleted_count": len(receipts),
            "skipped_count": 0 if dry_run else len(overdue) - len(receipts),
        },
    )
    return True


def _run(sessions: sessionmaker[Session], cutoff: datetime) -> int:
    with sessions() as db:
        org_ids = db.scalars(select(Organization.id).order_by(Organization.id)).all()

    reported = 0
    failure: Exception | None = None
    for org_id in org_ids:
        try:
            with sessions.begin() as db:
                written = _report_organization(db, org_id, cutoff)
            reported += written
        except Exception as exc:
            # A failed tenant rolls back independently. Other tenants can still finish.
            failure = exc
            logger.error(
                "Retention purge failed for organization=%s (%s)", org_id, type(exc).__name__
            )
    if failure is not None:
        raise failure
    return reported


async def run_retention_purge(ctx: dict[str, Any]) -> int:
    """Keep the eligibility cutoff and UTC day fixed across Arq retries."""
    sessions: sessionmaker[Session] = ctx.get("sessions") or SessionLocal
    enqueued_at: datetime = ctx.get("enqueue_time") or datetime.now(UTC)
    try:
        return await asyncio.to_thread(_run, sessions, enqueued_at.astimezone(UTC))
    except Exception as exc:
        raise Retry(defer=60) from exc
