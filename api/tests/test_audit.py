"""Audit endpoint tests."""

import csv
import io
import json
import logging
import uuid
from collections.abc import Callable
from datetime import UTC, datetime

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.audit_event import AuditEvent
from app.models.user import User

REGISTER_PAYLOAD = {
    "org_name": "Audit Org",
    "org_slug": "audit-org-1",
    "admin_full_name": "Audit Admin",
    "admin_email": "admin@auditorg.com",
    "admin_password": "SuperSecret123!",
}
EVENTS = "/api/v1/audit/events"
EXPORT = f"{EVENTS}/export"


@pytest.mark.asyncio
async def test_audit_events_created_on_register_and_login(
    async_client: AsyncClient, db_session: Session
) -> None:
    """Test that audit events are created on register and login."""
    # 1. Register
    response = await async_client.post("/api/v1/auth/register", json=REGISTER_PAYLOAD)
    assert response.status_code == 201

    events = db_session.query(AuditEvent).all()
    assert len(events) == 2
    actions = {e.action for e in events}
    assert actions == {"create_org", "create_user"}

    # 2. Login
    login_response = await async_client.post(
        "/api/v1/auth/login",
        json={
            "email": REGISTER_PAYLOAD["admin_email"],
            "password": REGISTER_PAYLOAD["admin_password"],
        },
    )
    assert login_response.status_code == 200

    events = db_session.query(AuditEvent).all()
    assert len(events) == 3
    actions = {e.action for e in events}
    assert actions == {"create_org", "create_user", "login"}


@pytest.mark.asyncio
async def test_audit_events_list_endpoint(async_client: AsyncClient, db_session: Session) -> None:
    """Test the admin endpoint to list audit events."""
    # Register and login to get admin access
    await async_client.post("/api/v1/auth/register", json=REGISTER_PAYLOAD)
    await async_client.post(
        "/api/v1/auth/login",
        json={
            "email": REGISTER_PAYLOAD["admin_email"],
            "password": REGISTER_PAYLOAD["admin_password"],
        },
    )

    # Fetch audit events
    response = await async_client.get("/api/v1/audit/events")
    assert response.status_code == 200
    data = response.json()
    assert data["total"] == 3
    assert len(data["items"]) == 3
    actions = {item["action"] for item in data["items"]}
    assert actions == {"create_org", "create_user", "login"}

    # Test pagination
    response_paged = await async_client.get("/api/v1/audit/events?page=1&size=2")
    assert response_paged.status_code == 200
    data_paged = response_paged.json()
    assert data_paged["total"] == 3
    assert len(data_paged["items"]) == 2


async def test_filter_and_export_are_admin_only_and_tenant_scoped(
    async_client: AsyncClient,
    committed_db: Session,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
) -> None:
    admin, outsider = create_user(), create_user()
    actor = create_user("recruiter", org_id=admin.org_id)
    viewer = create_user("viewer", org_id=admin.org_id)
    midnight = datetime(2026, 11, 12, tzinfo=UTC)
    latest = datetime(2026, 11, 12, 23, 59, 59, 999999, tzinfo=UTC)
    user_agent = '  =SUM(2,3)\r\n"quoted"'
    fixtures = [
        (admin.org_id, actor.id, "download_cv", "cv_document", month_day)
        for month_day in (midnight, latest, latest, datetime(2026, 11, 13, tzinfo=UTC))
    ] + [
        (outsider.org_id, actor.id, "download_cv", "cv_document", latest),
        (admin.org_id, actor.id, "download_cv", "candidate", latest),
        (admin.org_id, actor.id, "upload_cv", "cv_document", latest),
        (admin.org_id, viewer.id, "download_cv", "cv_document", latest),
    ]
    for index, (org, user, action, entity, created_at) in enumerate(fixtures, start=1):
        committed_db.add(
            AuditEvent(
                id=uuid.UUID(int=index),
                org_id=org,
                user_id=user,
                action=action,
                target_entity=entity,
                created_at=created_at,
                user_agent=user_agent,
                details={"file_count": 1},
            )
        )
    committed_db.commit()

    for url in (EVENTS, EXPORT):
        assert (await async_client.get(url)).status_code == 401
    for user in (actor, viewer):
        login_as(user)
        for url in (EVENTS, EXPORT):
            assert (await async_client.get(url)).status_code == 403

    login_as(admin)
    filters = {
        "actor_id": str(actor.id),
        "action": "download_cv",
        "entity": "cv_document",
        "from_date": "2026-11-12",
        "to_date": "2026-11-12",
    }
    for path in (EVENTS, EXPORT):
        for invalid in (
            {"from_date": "2026-11-13", "to_date": "2026-11-12"},
            {"from_date": "2026-11-31"},
            {"actor_id": "invalid-uuid"},
        ):
            assert (await async_client.get(path, params=invalid)).status_code == 422

    response = await async_client.get(EVENTS, params={**filters, "size": 1})
    assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
    first = response.json()
    assert (first["page"], first["size"], first["total"]) == (1, 1, 3)
    assert [row["id"] for row in first["items"]] == [str(uuid.UUID(int=3))]
    second = await async_client.get(EVENTS, params={**filters, "page": 2, "size": 1})
    assert [row["id"] for row in second.json()["items"]] == [str(uuid.UUID(int=2))]

    exact = await async_client.get(
        EVENTS, params={**filters, "to_date": "2026-11-12T02:00:00+02:00"}
    )
    assert [row["id"] for row in exact.json()["items"]] == [str(uuid.UUID(int=1))]

    exported = await async_client.get(EXPORT, params=filters)
    assert exported.status_code == 200
    assert exported.headers["content-type"] == "text/csv; charset=utf-8"
    assert exported.headers["content-disposition"] == 'attachment; filename="audit-events.csv"'
    assert exported.headers["cache-control"] == "no-store"
    rows = list(csv.DictReader(io.StringIO(exported.text)))
    assert [row["id"] for row in rows] == [str(uuid.UUID(int=i)) for i in (3, 2, 1)]
    assert all(
        row["org_id"] == str(admin.org_id) and row["user_id"] == str(actor.id) for row in rows
    )
    assert all(json.loads(row["details"]) == {"file_count": 1} for row in rows)
    assert all(row["user_agent"] == "'" + user_agent for row in rows)

    empty = await async_client.get(EXPORT, params={"action": "unknown_action"})
    assert empty.status_code == 200 and len(empty.text.splitlines()) == 1
    audits = committed_db.scalars(
        select(AuditEvent).where(AuditEvent.action == "export_audit_events")
    ).all()
    assert sorted(event.details["event_count"] for event in audits) == [0, 3]
    assert {(event.org_id, event.user_id) for event in audits} == {(admin.org_id, admin.id)}


def test_candidate_access_logs_omit_search_terms(caplog: pytest.LogCaptureFixture) -> None:
    access = logging.getLogger("uvicorn.access")
    with caplog.at_level(logging.INFO, logger="uvicorn.access"):
        access.info(
            '%s - "%s %s HTTP/%s" %d',
            "127.0.0.1:12345",
            "GET",
            "/api/v1/candidates?search=zelda.qm.deltest%40example.com",
            "1.1",
            200,
        )
        access.info(
            '%s - "%s %s HTTP/%s" %d',
            "127.0.0.1:12345",
            "GET",
            "/api/v1/jobs?page=2",
            "1.1",
            200,
        )
    assert "GET /api/v1/candidates HTTP/1.1" in caplog.text
    assert "zelda.qm.deltest" not in caplog.text
    assert "GET /api/v1/jobs HTTP/1.1" in caplog.text
    assert "page=2" not in caplog.text
    assert "127.0.0.1" not in caplog.text
