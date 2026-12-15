"""Verify administrative export, expiry review and durable bulk erasure."""

import asyncio
import uuid
from collections.abc import Callable
from datetime import UTC, datetime, timedelta

import pytest
from arq import Retry
from httpx import AsyncClient
from sqlalchemy import select, text
from sqlalchemy.orm import Session, sessionmaker

from app.models.application import Application
from app.models.application_score import ApplicationScore
from app.models.audit_event import AuditEvent
from app.models.candidate import Candidate
from app.models.candidate_retention_extension import CandidateRetentionExtension
from app.models.job import Job
from app.models.organization import Organization
from app.models.pipeline_stage import PipelineStage
from app.models.retention_purge_report import RetentionPurgeReport
from app.models.score import Score
from app.models.user import User
from app.schemas.retention import RetentionDeadline
from app.services import retention_purge
from app.services.candidate_deletion import purge_candidate_files
from app.services.storage import LocalDiskStorage
from app.worker import WorkerSettings

POLICY = "/api/v1/orgs/current/retention"
LATEST_PURGE_REPORT = f"{POLICY}/purge-reports/latest"
REVIEW = "/api/v1/candidates/retention"
CANDIDATES = "/api/v1/candidates"


def _candidate(db: Session, owner: User) -> Candidate:
    candidate = Candidate(
        org_id=owner.org_id, full_name="Test Candidate", email=f"{uuid.uuid4()}@example.com"
    )
    db.add(candidate)
    db.commit()
    return candidate


def _stage(db: Session, org_id: uuid.UUID, stage_type: str) -> uuid.UUID:
    return db.scalars(
        select(PipelineStage.id).where(
            PipelineStage.org_id == org_id, PipelineStage.stage_type == stage_type
        )
    ).one()


def _application(
    db: Session, candidate: Candidate, *, closed_at: datetime | None = None
) -> Application:
    job = Job(org_id=candidate.org_id, title="Engineer", description="Python")
    db.add(job)
    db.flush()
    status = "rejected" if closed_at else "active"
    application = Application(
        org_id=candidate.org_id,
        job_id=job.id,
        candidate_id=candidate.id,
        stage_id=_stage(db, candidate.org_id, "rejected" if closed_at else "applied"),
        status=status,
        closed_at=closed_at,
    )
    db.add(application)
    db.commit()
    return application


async def test_retention_uses_last_terminal_application_and_calendar_months(
    async_client: AsyncClient,
    committed_db: Session,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
) -> None:
    admin = create_user()
    outsider = create_user()
    login_as(admin)
    assert (await async_client.get(POLICY)).json() == {
        "retention_months": 6,
        "auto_purge_enabled": False,
    }
    old_date = datetime(2024, 8, 31, 12, 0, tzinfo=UTC)
    due_candidate = _candidate(committed_db, admin)
    _application(committed_db, due_candidate, closed_at=old_date)
    still_open = _candidate(committed_db, admin)
    _application(committed_db, still_open, closed_at=old_date - timedelta(days=1))
    last_open = _application(committed_db, still_open)
    _candidate(committed_db, admin)  # Without an application the clock has not started.
    _application(committed_db, _candidate(committed_db, outsider), closed_at=old_date)

    review = await async_client.get(f"{REVIEW}/due?days=0&per_page=1")
    assert review.status_code == 200, review.text
    assert review.headers["cache-control"] == "no-store"
    assert review.json()["pagination"]["total_items"] == 1
    (item,) = review.json()["items"]
    assert item["candidate_id"] == str(due_candidate.id)
    assert datetime.fromisoformat(item["deletion_due_at"]) == datetime(2025, 2, 28, 12, tzinfo=UTC)
    assert datetime.fromisoformat(item["last_application_closed_at"]) == old_date

    stage_id = _stage(committed_db, admin.org_id, "rejected")
    moved = await async_client.post(
        f"/api/v1/applications/{last_open.id}/stage",
        json={"stage_id": str(stage_id), "reason": "other", "note": "Role filled"},
    )
    assert moved.status_code == 200, moved.text
    committed_db.refresh(last_open)
    assert last_open.closed_at is not None
    assert datetime.fromisoformat(moved.json()["updated_at"]) == last_open.closed_at
    assert (await async_client.get(f"{REVIEW}/due")).json()["pagination"]["total_items"] == 1
    assert (await async_client.patch(POLICY, json={"retention_months": 0})).status_code == 200
    review = (await async_client.get(f"{REVIEW}/due?days=0")).json()
    assert [row["candidate_id"] for row in review["items"]] == [
        str(due_candidate.id),
        str(still_open.id),
    ]
    assert datetime.fromisoformat(review["items"][1]["deletion_due_at"]) == last_open.closed_at
    assert committed_db.query(Candidate).count() == 4  # Review never removes candidates.
    audit = committed_db.scalars(
        select(AuditEvent).where(AuditEvent.action == "update_retention_policy")
    ).one()
    assert audit.details == {"previous_months": 6, "retention_months": 0}
    assert audit.org_id == admin.org_id and audit.user_id == admin.id
    login_as(outsider)
    assert (await async_client.get(POLICY)).json() == {
        "retention_months": 6,
        "auto_purge_enabled": False,
    }


async def test_bulk_actions_validate_then_use_b21_cleanup(
    deleted_ids: Callable[[], set[uuid.UUID]],
    async_client: AsyncClient,
    committed_db: Session,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
    cv_storage: LocalDiskStorage,
) -> None:
    admin = create_user()
    login_as(admin)
    first, second, active = (_candidate(committed_db, admin) for _ in range(3))
    closed_at = datetime(2024, 1, 1, tzinfo=UTC)
    _application(committed_db, first, closed_at=closed_at)
    _application(committed_db, second, closed_at=closed_at)
    _application(committed_db, active, closed_at=closed_at)
    foreign = _candidate(committed_db, create_user())
    _application(committed_db, foreign, closed_at=closed_at)
    first.cv_file_path = "legacy/private.pdf"
    committed_db.commit()
    cv_storage.save("legacy/private.pdf", b"sample CV")
    assert (await async_client.get(f"{REVIEW}/due")).json()["pagination"]["total_items"] == 3
    _application(committed_db, active)  # A new application invalidates the prior review.

    for unavailable, status in ((active, 409), (foreign, 404)):
        failed = await async_client.post(
            f"{REVIEW}/delete", json={"candidate_ids": [str(first.id), str(unavailable.id)]}
        )
        assert failed.status_code == status, failed.text
        assert committed_db.query(Candidate).count() == 4
    now = datetime.now(UTC)
    extension = {
        "candidate_ids": [str(first.id), str(second.id)],
        "retain_until": (now + timedelta(days=12)).isoformat(),
    }
    assert (await async_client.post(f"{REVIEW}/extend", json=extension)).status_code == 422
    assert (
        await async_client.post(f"{REVIEW}/extend", json={**extension, "basis": "  "})
    ).status_code == 422
    basis = "Candidate opted into the talent pool"
    extended = await async_client.post(f"{REVIEW}/extend", json={**extension, "basis": basis})
    assert extended.status_code == 200, extended.text
    assert len(extended.json()) == 2
    assert (
        await async_client.post(
            f"{REVIEW}/extend",
            json={
                **extension,
                "basis": basis,
                "retain_until": (now + timedelta(days=14)).isoformat(),
            },
        )
    ).status_code == 409
    assert (await async_client.get(f"{REVIEW}/due?days=0")).json()["items"] == []
    assert (await async_client.get(f"{REVIEW}/due?days=20")).json()["pagination"][
        "total_items"
    ] == 2
    ineligible = {"candidate_ids": extension["candidate_ids"], "days": 0}
    assert (await async_client.post(f"{REVIEW}/delete", json=ineligible)).status_code == 409
    selected = {"candidate_ids": extension["candidate_ids"], "days": 20}
    erased = await async_client.post(f"{REVIEW}/delete", json=selected)
    assert erased.status_code == 200, erased.text
    pending, completed = erased.json()
    assert pending["cleanup"]["status"] == "pending"
    assert completed["cleanup"]["status"] == "completed"
    retry = await async_client.post(f"{REVIEW}/delete", json=selected)
    assert retry.status_code == 200
    for before, after in zip(erased.json(), retry.json(), strict=True):
        assert before["candidate_id"] == after["candidate_id"]
        assert before["cleanup"]["id"] == after["cleanup"]["id"]
        assert before["cleanup"]["status"] == after["cleanup"]["status"]
    assert deleted_ids() == {first.id, second.id}
    assert set(committed_db.scalars(select(Candidate.id))) == {active.id, foreign.id}
    assert committed_db.query(CandidateRetentionExtension).count() == 0
    assert committed_db.query(AuditEvent).filter_by(action="delete_candidate").count() == 2
    extensions = committed_db.scalars(
        select(AuditEvent).where(AuditEvent.action == "extend_candidate_retention")
    ).all()
    assert {str(event.target_id) for event in extensions} == set(extension["candidate_ids"])
    assert all(event.user_id == admin.id and event.org_id == admin.org_id for event in extensions)
    assert basis not in str([row.details for row in committed_db.scalars(select(AuditEvent))])
    assert cv_storage.exists("legacy/private.pdf")
    ctx = {"sessions": sessionmaker(bind=committed_db.get_bind()), "storage": cv_storage}
    assert await purge_candidate_files(ctx) == 1
    assert not cv_storage.exists("legacy/private.pdf")
    assert (await async_client.get(pending["status_url"])).json()["status"] == "completed"


async def test_export_contains_stored_history_and_is_admin_only(
    async_client: AsyncClient,
    committed_db: Session,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
) -> None:
    admin = create_user()
    candidate = _candidate(committed_db, admin)
    candidate.raw_text = "Stored CV text"
    candidate.parsed_data = {"summary": "Corrected profile"}
    candidate.parsed_data_original = {"summary": "Original profile"}
    application = _application(committed_db, candidate)
    export_url = f"{CANDIDATES}/{candidate.id}/export"
    login_as(admin)
    stage_id = _stage(committed_db, admin.org_id, "rejected")
    moved = await async_client.post(
        f"/api/v1/applications/{application.id}/stage",
        json={"stage_id": str(stage_id), "reason": "other", "note": "Recorded decision note"},
    )
    assert moved.status_code == 200, moved.text
    for current, model_version in ((False, "older"), (True, "current")):
        committed_db.add(
            ApplicationScore(
                org_id=admin.org_id,
                application_id=application.id,
                status="scored",
                score=71,
                band="moderate",
                model_version=model_version,
                explanation={"stored": model_version},
                inputs_hash="a" * 64,
                computed_at=datetime(2024, 1, 2 if current else 1, tzinfo=UTC),
                is_current=current,
            )
        )
    committed_db.add(
        Score(
            org_id=admin.org_id,
            application_id=application.id,
            job_id=application.job_id,
            candidate_id=candidate.id,
            overall_score=69,
            semantic_score=69,
            model_version="legacy",
            component_breakdown={"matched_skills": ["Python"]},
        )
    )
    committed_db.commit()
    for role in ("recruiter", "viewer"):
        login_as(create_user(role, org_id=admin.org_id))
        assert (await async_client.get(export_url)).status_code == 403
        assert (await async_client.get(POLICY)).status_code == 403
        assert (await async_client.patch(POLICY, json={"retention_months": 1})).status_code == 403
        assert (await async_client.get(f"{REVIEW}/due")).status_code == 403
        assert (
            await async_client.post(f"{REVIEW}/delete", json={"candidate_ids": [str(candidate.id)]})
        ).status_code == 403
        assert (
            await async_client.post(
                f"{REVIEW}/extend",
                json={
                    "candidate_ids": [str(candidate.id)],
                    "basis": "Updated consent",
                    "retain_until": (datetime.now(UTC) + timedelta(days=90)).isoformat(),
                },
            )
        ).status_code == 403

    login_as(create_user())
    assert (await async_client.get(export_url)).status_code == 404
    login_as(admin)
    response = await async_client.get(export_url)
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "no-store"
    assert (
        response.headers["content-disposition"]
        == f'attachment; filename="candidate-{candidate.id}.json"'
    )
    export = response.json()
    assert export["profile"]["raw_text"] == "Stored CV text"
    assert "cv_file_path" not in export["profile"]
    assert export["parsed_data"] == {"summary": "Corrected profile"}
    assert export["parsed_data_original"] == {"summary": "Original profile"}
    (record,) = export["applications"]
    assert record["id"] == str(application.id) and record["rejection_reason"] == "other"
    assert record["stage_history"][-1]["note"] == "Recorded decision note"
    assert record["decision_events"][-1]["reason_code"] == "other"
    assert [row["explanation"] for row in record["scores"]] == [
        {"stored": "older"},
        {"stored": "current"},
    ]
    assert record["legacy_scores"][0]["component_breakdown"] == {"matched_skills": ["Python"]}
    event = committed_db.scalars(
        select(AuditEvent).where(AuditEvent.action == "export_candidate")
    ).one()
    assert (event.target_id, event.org_id, event.user_id) == (candidate.id, admin.org_id, admin.id)
    assert event.details == {} and event.ip_address and event.user_agent


def test_retention_purge_is_scheduled_daily_in_utc() -> None:
    (job,) = [
        job
        for job in WorkerSettings.cron_jobs
        if job.coroutine is retention_purge.run_retention_purge
    ]
    assert WorkerSettings.timezone is UTC
    assert (job.hour, job.minute, job.second) == (2, 0, 0)
    assert job.run_at_startup is False and job.max_tries == 5


async def test_scheduled_purge_defaults_to_dry_run_and_reports_only_overdue_candidates(
    async_client: AsyncClient,
    committed_db: Session,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
    cv_storage: LocalDiskStorage,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert (await async_client.get(LATEST_PURGE_REPORT)).status_code == 401
    admin, other_admin = create_user(), create_user()
    login_as(admin)
    assert (await async_client.get(LATEST_PURGE_REPORT)).status_code == 404
    cutoff = datetime(2026, 12, 1, 2, tzinfo=UTC)
    closed = datetime(2025, 1, 1, tzinfo=UTC)
    overdue, extended, active, too_recent = (_candidate(committed_db, admin) for _ in range(4))
    outsider = _candidate(committed_db, other_admin)
    _candidate(committed_db, admin)  # No application exists to start the retention clock.
    for candidate in (overdue, extended, active, outsider):
        _application(committed_db, candidate, closed_at=closed)
    _application(committed_db, too_recent, closed_at=cutoff - timedelta(days=1))
    _application(committed_db, active)
    overdue.cv_file_path = "legacy/purge-preview.pdf"
    cv_storage.save(overdue.cv_file_path, b"sample CV")
    committed_db.add(
        CandidateRetentionExtension(
            org_id=admin.org_id,
            candidate_id=extended.id,
            retain_until=cutoff + timedelta(seconds=1),
            basis="Retention extended",
            created_by=admin.id,
        )
    )
    committed_db.commit()

    def forbidden(*args: object, **kwargs: object) -> None:
        pytest.fail("dry-run mode called the B-21 deletion service")

    monkeypatch.setattr(retention_purge, "request_candidate_deletion", forbidden)
    ctx = {
        "sessions": sessionmaker(bind=committed_db.get_bind(), autoflush=False),
        "enqueue_time": cutoff,
    }
    assert await retention_purge.run_retention_purge(ctx) == 2
    assert await retention_purge.run_retention_purge(ctx) == 0
    assert committed_db.query(Candidate).count() == 6
    assert cv_storage.exists("legacy/purge-preview.pdf")

    preview = await async_client.get(LATEST_PURGE_REPORT)
    assert preview.status_code == 200 and preview.headers["cache-control"] == "no-store"
    assert "Test Candidate" not in preview.text and "legacy/purge-preview.pdf" not in preview.text
    report = preview.json()
    assert report["dry_run"] is True and report["run_date"] == "2026-12-01"
    assert datetime.fromisoformat(report["cutoff_at"]) == cutoff
    (item,) = report["items"]
    assert item["candidate_id"] == str(overdue.id)
    assert item["outcome"] == "due" and item["deletion_receipt_id"] is None
    assert datetime.fromisoformat(item["deletion_due_at"]) == datetime(2025, 7, 1, tzinfo=UTC)

    login_as(other_admin)
    other_report = (await async_client.get(LATEST_PURGE_REPORT)).json()
    assert [row["candidate_id"] for row in other_report["items"]] == [str(outsider.id)]
    login_as(create_user("recruiter", org_id=admin.org_id))
    assert (await async_client.get(LATEST_PURGE_REPORT)).status_code == 403
    summaries = committed_db.scalars(
        select(AuditEvent).where(AuditEvent.action == "run_retention_purge")
    ).all()
    assert len(summaries) == 2
    assert all(
        event.user_id is None
        and event.details
        == {
            "dry_run": True,
            "due_count": 1,
            "deleted_count": 0,
            "skipped_count": 0,
        }
        for event in summaries
    )
    assert committed_db.query(AuditEvent).filter_by(action="delete_candidate").count() == 0


async def test_scheduled_deletion_requires_admin_opt_in_and_uses_b21_receipts(
    async_client: AsyncClient,
    committed_db: Session,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
    cv_storage: LocalDiskStorage,
) -> None:
    admin, outsider = create_user(), create_user()
    login_as(create_user("recruiter", org_id=admin.org_id))
    assert (await async_client.patch(POLICY, json={"auto_purge_enabled": True})).status_code == 403
    login_as(admin)
    assert (
        await async_client.patch(POLICY, json={"auto_purge_enabled": "true"})
    ).status_code == 422
    enabled = await async_client.patch(POLICY, json={"auto_purge_enabled": True})
    assert enabled.json() == {"retention_months": 6, "auto_purge_enabled": True}

    old, foreign = _candidate(committed_db, admin), _candidate(committed_db, outsider)
    cutoff = datetime(2026, 12, 1, 2, tzinfo=UTC)
    for candidate in (old, foreign):
        _application(committed_db, candidate, closed_at=datetime(2025, 1, 1, tzinfo=UTC))
    old_id = old.id
    old.cv_file_path = "legacy/purge-delete.pdf"
    cv_storage.save(old.cv_file_path, b"sample CV")
    committed_db.commit()
    ctx = {
        "sessions": sessionmaker(bind=committed_db.get_bind(), autoflush=False),
        "enqueue_time": cutoff,
    }
    runs = await asyncio.gather(
        retention_purge.run_retention_purge(ctx), retention_purge.run_retention_purge(ctx)
    )
    assert sum(runs) == 2 and committed_db.query(RetentionPurgeReport).count() == 2
    assert set(committed_db.scalars(select(Candidate.id))) == {foreign.id}
    report = (await async_client.get(LATEST_PURGE_REPORT)).json()
    assert report["dry_run"] is False
    (item,) = report["items"]
    assert item["candidate_id"] == str(old_id) and item["outcome"] == "deleted"
    receipt_url = f"{CANDIDATES}/{old_id}/deletion"
    receipt = (await async_client.get(receipt_url)).json()
    assert receipt["id"] == item["deletion_receipt_id"] and receipt["status"] == "pending"
    event = committed_db.query(AuditEvent).filter_by(action="delete_candidate").one()
    assert event.org_id == admin.org_id and event.target_id == old_id and event.user_id is None
    opt_in = committed_db.query(AuditEvent).filter_by(action="change_retention_auto_purge").one()
    assert opt_in.user_id == admin.id and opt_in.details == {"enabled": True}
    assert cv_storage.exists("legacy/purge-delete.pdf")
    assert await purge_candidate_files({**ctx, "storage": cv_storage}) == 1
    assert not cv_storage.exists("legacy/purge-delete.pdf")
    assert (await async_client.get(receipt_url)).json()["status"] == "completed"

    assert (await async_client.patch(POLICY, json={"auto_purge_enabled": False})).json()[
        "auto_purge_enabled"
    ] is False
    retained = _candidate(committed_db, admin)
    _application(committed_db, retained, closed_at=datetime(2025, 1, 1, tzinfo=UTC))
    assert (
        await retention_purge.run_retention_purge(
            {**ctx, "enqueue_time": cutoff + timedelta(days=1)}
        )
        == 2
    )
    latest = (await async_client.get(LATEST_PURGE_REPORT)).json()
    assert latest["dry_run"] is True
    assert [row["candidate_id"] for row in latest["items"]] == [str(retained.id)]


async def test_failed_organization_rolls_back_midway_and_retry_preserves_other_reports(
    deleted_ids: Callable[[], set[uuid.UUID]],
    async_client: AsyncClient,
    committed_db: Session,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    admin, other_admin = create_user(), create_user()
    login_as(admin)
    assert (await async_client.patch(POLICY, json={"auto_purge_enabled": True})).status_code == 200
    old = [_candidate(committed_db, admin) for _ in range(2)]
    for candidate in old:
        _application(committed_db, candidate, closed_at=datetime(2025, 1, 1, tzinfo=UTC))
    candidate_ids = {candidate.id for candidate in old}
    ctx = {
        "sessions": sessionmaker(bind=committed_db.get_bind(), autoflush=False),
        "enqueue_time": datetime(2026, 12, 1, 2, tzinfo=UTC),
    }
    delete_candidate = retention_purge.request_candidate_deletion
    attempted: list[uuid.UUID] = []

    def error_after_second(
        db: Session, org_id: uuid.UUID, candidate_id: uuid.UUID, *, actor_id: uuid.UUID | None
    ):
        receipt = delete_candidate(db, org_id, candidate_id, actor_id=actor_id)
        db.flush()
        attempted.append(candidate_id)
        if len(attempted) == 2:
            raise RuntimeError("Injected worker failure")
        return receipt

    with monkeypatch.context() as patch:
        patch.setattr(retention_purge, "request_candidate_deletion", error_after_second)
        with pytest.raises(Retry):
            await retention_purge.run_retention_purge(ctx)
    assert deleted_ids() == set()
    assert set(attempted) == candidate_ids
    assert set(committed_db.scalars(select(Candidate.id))) == candidate_ids
    assert committed_db.query(AuditEvent).filter_by(action="delete_candidate").count() == 0
    other_report = committed_db.query(RetentionPurgeReport).one()
    assert other_report.org_id == other_admin.org_id
    assert (await async_client.get(LATEST_PURGE_REPORT)).status_code == 404

    assert await retention_purge.run_retention_purge(ctx) == 1
    assert await retention_purge.run_retention_purge(ctx) == 0
    assert committed_db.query(Candidate).count() == 0
    assert committed_db.query(AuditEvent).filter_by(action="delete_candidate").count() == 2
    summaries = committed_db.query(AuditEvent).filter_by(action="run_retention_purge").all()
    assert deleted_ids() == candidate_ids
    assert len(summaries) == 2 and sum(event.details["deleted_count"] for event in summaries) == 2
    assert committed_db.query(RetentionPurgeReport).count() == 2


async def test_worker_rechecks_eligibility_after_listing_overdue_candidates(
    async_client: AsyncClient,
    committed_db: Session,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    admin = create_user()
    login_as(admin)
    assert (await async_client.patch(POLICY, json={"auto_purge_enabled": True})).status_code == 200
    candidate = _candidate(committed_db, admin)
    _application(committed_db, candidate, closed_at=datetime(2025, 1, 1, tzinfo=UTC))
    candidate_id = candidate.id
    sessions = sessionmaker(bind=committed_db.get_bind(), autoflush=False)
    list_overdue = retention_purge.list_overdue_candidates

    def list_then_apply(
        db: Session, org: Organization, cutoff: datetime
    ) -> list[RetentionDeadline]:
        overdue = list_overdue(db, org, cutoff)
        with sessions() as writer:
            writer.execute(text("SET LOCAL lock_timeout = '2s'"))
            fresh = writer.get(Candidate, candidate_id)
            assert fresh is not None
            _application(writer, fresh)
        return overdue

    monkeypatch.setattr(retention_purge, "list_overdue_candidates", list_then_apply)
    assert (
        await retention_purge.run_retention_purge(
            {
                "sessions": sessions,
                "enqueue_time": datetime(2026, 12, 1, 2, tzinfo=UTC),
            }
        )
        == 1
    )
    assert committed_db.query(Candidate).count() == 1
    assert committed_db.query(AuditEvent).filter_by(action="delete_candidate").count() == 0
    report = (await async_client.get(LATEST_PURGE_REPORT)).json()
    (item,) = report["items"]
    assert item["candidate_id"] == str(candidate_id)
    assert item["outcome"] == "skipped" and item["deletion_receipt_id"] is None
