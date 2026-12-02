"""Admin-only reads and exports of the organization's audit log."""

import csv
import json
import uuid
from collections.abc import Iterator
from datetime import UTC, date, datetime, time
from tempfile import TemporaryFile
from typing import Any, TextIO

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import AwareDatetime
from sqlalchemy import Select, func, select
from sqlalchemy.orm import Session

from app.core.dependencies import get_current_admin, get_tenant_db
from app.core.rate_limit import RATE_LIMIT_RESPONSES, limit_export
from app.models.audit_event import AuditEvent
from app.models.user import User
from app.schemas.audit import AuditEventResponse, PaginatedAuditEvents
from app.services.audit_service import log_audit_event

router = APIRouter(prefix="/audit", tags=["Audit"])


def _filtered_events(
    actor_id: uuid.UUID | None = Query(None),
    action: str | None = Query(None, min_length=1, max_length=100),
    entity: str | None = Query(None, min_length=1, max_length=50),
    from_date: AwareDatetime | date | None = Query(None),
    to_date: AwareDatetime | date | None = Query(None),
    admin: User = Depends(get_current_admin),
) -> Select[Any]:
    start = (
        datetime.combine(from_date, time.min, tzinfo=UTC)
        if isinstance(from_date, date) and not isinstance(from_date, datetime)
        else from_date
    )
    end = (
        datetime.combine(to_date, time.max, tzinfo=UTC)
        if isinstance(to_date, date) and not isinstance(to_date, datetime)
        else to_date
    )
    if start is not None and end is not None and start > end:
        raise HTTPException(422, "from_date must be on or before to_date")

    query = select(AuditEvent).where(AuditEvent.org_id == admin.org_id)
    if actor_id is not None:
        query = query.where(AuditEvent.user_id == actor_id)
    if action is not None:
        query = query.where(AuditEvent.action == action)
    if entity is not None:
        query = query.where(AuditEvent.target_entity == entity)
    if start is not None:
        query = query.where(AuditEvent.created_at >= start)
    if end is not None:
        query = query.where(AuditEvent.created_at <= end)
    return query


def _csv_cell(value: object) -> object:
    # CSV quoting preserves cell boundaries. Prefix spreadsheet formula and control characters.
    if isinstance(value, str) and (
        value.startswith(("\t", "\r", "\n")) or value.lstrip().startswith(("=", "+", "-", "@"))
    ):
        return "'" + value
    return value


def _file_chunks(file: TextIO) -> Iterator[str]:
    with file:
        while chunk := file.read(65536):
            yield chunk


@router.get(
    "/events",
    summary="List paginated audit events for the current organization",
    operation_id="listAuditEvents",
)
def list_audit_events(
    response: Response,
    page: int = Query(1, ge=1),
    size: int = Query(50, ge=1, le=100),
    _current_admin: User = Depends(get_current_admin),
    db: Session = Depends(get_tenant_db),
    query: Select[Any] = Depends(_filtered_events),
) -> PaginatedAuditEvents:
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    items = db.scalars(
        query.order_by(AuditEvent.created_at.desc(), AuditEvent.id.desc())
        .offset((page - 1) * size)
        .limit(size)
    )
    response.headers["Cache-Control"] = "no-store"
    return PaginatedAuditEvents(
        items=[AuditEventResponse.model_validate(item) for item in items],
        total=total,
        page=page,
        size=size,
    )


@router.get(
    "/events/export",
    operation_id="exportAuditEvents",
    response_class=StreamingResponse,
    responses={
        200: {"content": {"text/csv": {"schema": {"type": "string"}}}},
        **RATE_LIMIT_RESPONSES,
    },
)
def export_audit_events(
    request: Request,
    admin: User = Depends(limit_export),
    db: Session = Depends(get_tenant_db),
    query: Select[Any] = Depends(_filtered_events),
) -> StreamingResponse:
    columns = tuple(AuditEventResponse.model_fields)
    file = TemporaryFile(mode="w+t", encoding="utf-8", newline="")
    try:
        writer = csv.writer(file, quoting=csv.QUOTE_ALL)
        writer.writerow(columns)
        rows = db.scalars(
            query.order_by(AuditEvent.created_at.desc(), AuditEvent.id.desc()).execution_options(
                yield_per=1000
            )
        )
        count = 0
        for event in rows:
            record = AuditEventResponse.model_validate(event).model_dump(mode="json")
            record["details"] = json.dumps(record["details"], ensure_ascii=False)
            writer.writerow(_csv_cell(record[column]) for column in columns)
            count += 1
        file.seek(0)
        log_audit_event(
            db,
            admin.org_id,
            action="export_audit_events",
            target_entity="audit_event",
            user_id=admin.id,
            details={"event_count": count},
            request=request,
        )
        db.commit()
    except BaseException:
        file.close()
        raise
    return StreamingResponse(
        _file_chunks(file),
        media_type="text/csv",
        headers={
            "Content-Disposition": 'attachment; filename="audit-events.csv"',
            "Cache-Control": "no-store",
        },
    )
