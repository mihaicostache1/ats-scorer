"""Exercise the hiring workflow against Postgres and a real Arq worker."""

import asyncio
from collections.abc import AsyncIterator
from contextlib import suppress
from dataclasses import replace
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

import pymupdf
import pytest
from arq.worker import create_worker
from httpx import ASGITransport, AsyncClient, Response

from app.core.config import settings
from app.main import app
from app.services.job_queue import get_job_queue, redis_settings
from app.services.storage import LocalDiskStorage
from app.worker import WorkerSettings


@pytest.fixture
async def recruiter_client(async_client: AsyncClient) -> AsyncIterator[AsyncClient]:
    async with AsyncClient(
        transport=ASGITransport(app=app),
        base_url=async_client.base_url,
        headers={"Origin": async_client.headers["Origin"]},
    ) as client:
        yield client


@pytest.fixture
async def live_worker(
    async_client: AsyncClient,
    cv_storage: LocalDiskStorage,
    monkeypatch: pytest.MonkeyPatch,
) -> AsyncIterator[None]:
    monkeypatch.delitem(app.dependency_overrides, get_job_queue)
    monkeypatch.setattr(settings, "ATS_EMBEDDING_MODEL_DIR", "")
    # Use the registered jobs and shared storage. Per-tick IDs avoid Arq's one-minute
    # in-progress guard on the fixed production IDs when running cron every second.
    worker = create_worker(
        WorkerSettings,
        cron_jobs=[
            replace(job, second=None, job_id=None)
            for job in WorkerSettings.cron_jobs
            if job.job_id in {"rescore_pending", "purge_candidate_files"}
        ],
        ctx={"storage": cv_storage},
        redis_settings=redis_settings(fail_fast=True),
        on_startup=None,  # The API suite uses the disposable database's owner login.
        handle_signals=False,
    )
    task = asyncio.create_task(worker.async_run())
    try:
        yield
    finally:
        task.cancel()
        try:
            with suppress(asyncio.CancelledError):
                await task
            # Finish active jobs before the database fixture drops its tables.
            await asyncio.gather(*worker.tasks.values())
            assert worker.jobs_failed == 0, repr(worker)
        finally:
            await worker.close()


def _json(response: Response, expected_status: int = 200) -> Any:
    assert response.status_code == expected_status, (
        f"{response.request.method} {response.request.url.path}: "
        f"{response.status_code} {response.text}"
    )
    return response.json()


async def _wait_for_status(
    client: AsyncClient, url: str, expected: str, *, pending: set[str]
) -> dict[str, Any]:
    result = None
    try:
        async with asyncio.timeout(45):
            while True:
                result = _json(await client.get(url))
                if result["status"] == expected:
                    return result
                assert result["status"] in pending, f"{url}: expected {expected}, got {result}"
                await asyncio.sleep(0.25)
    except TimeoutError:
        pytest.fail(f"{url}: timed out waiting for {expected}, last response: {result}")


def _cv_pdf() -> bytes:
    with pymupdf.open() as pdf:
        pdf.new_page().insert_text(
            (72, 72),
            "Jamie Example\njamie@example.com\n\n"
            "SUMMARY\nBackend engineer building APIs.\n\n"
            "SKILLS\nPython, FastAPI, PostgreSQL\n\n"
            "EXPERIENCE\nBackend Engineer at Example Labs\nJanuary 2018 - December 2023\n"
            "Built web applications and APIs in Python.",
        )
        return pdf.tobytes()


async def test_hiring_flow(
    async_client: AsyncClient,
    recruiter_client: AsyncClient,
    live_worker: None,
    tmp_path: Path,
) -> None:
    admin, recruiter = async_client, recruiter_client
    registered = _json(
        await admin.post(
            "/api/v1/auth/register",
            json={
                "org_name": "Hiring Flow",
                "org_slug": "hiring-flow",
                "admin_full_name": "Alice Admin",
                "admin_email": "admin@example.com",
                "admin_password": "AdminExample123!",
            },
        ),
        201,
    )
    credentials = {"email": "recruiter@example.com", "password": "RecruiterExample123!"}
    invitation = _json(
        await admin.post(
            "/api/v1/users/invitations", json={"email": credentials["email"], "role": "recruiter"}
        ),
        201,
    )
    token = parse_qs(urlsplit(invitation["invite_url"]).fragment)["token"][0]
    accepted = _json(
        await recruiter.post(
            "/api/v1/auth/accept-invite",
            json={
                "token": token,
                "full_name": "Riley Recruiter",
                "password": credentials["password"],
            },
        ),
        201,
    )
    assert accepted["org_id"] == registered["org_id"]
    assert accepted["role"] == "recruiter"
    _json(await recruiter.post("/api/v1/auth/login", json=credentials))

    job = _json(
        await recruiter.post(
            "/api/v1/jobs",
            json={"title": "Backend Engineer", "description": "Build backend APIs in Python."},
        ),
        201,
    )
    job_url = f"/api/v1/jobs/{job['id']}"
    _json(await recruiter.patch(f"{job_url}/status", json={"status": "open"}))
    stages = {
        stage["stage_type"]: stage["id"]
        for stage in _json(await recruiter.get(f"{job_url}/stages"))
    }
    candidate = _json(
        await recruiter.post(
            "/api/v1/candidates", json={"full_name": "Jamie Example", "email": "jamie@example.com"}
        ),
        201,
    )
    candidate_url = f"/api/v1/candidates/{candidate['id']}"
    application = _json(
        await recruiter.post(
            "/api/v1/applications", json={"job_id": job["id"], "candidate_id": candidate["id"]}
        ),
        201,
    )
    assert application["stage_id"] == stages["applied"]
    application_url = f"/api/v1/applications/{application['id']}"

    pdf = _cv_pdf()
    document = _json(
        await recruiter.post(
            f"{candidate_url}/cv", files={"file": ("resume.pdf", pdf, "application/pdf")}
        ),
        201,
    )
    assert document["status"] == "queued"
    document_url = f"{candidate_url}/cv/{document['id']}"
    parsed = await _wait_for_status(
        recruiter, document_url, "parsed", pending={"queued", "extracting", "extracted"}
    )
    assert parsed["attempts"] == 1
    profile = _json(await recruiter.get(candidate_url))["parsed_data"]
    assert {skill["normalized"] for skill in profile["skills"]} == {
        "Python",
        "FastAPI",
        "PostgreSQL",
    }
    download = await recruiter.get(f"{document_url}/download")
    assert download.status_code == 200 and download.content == pdf
    (storage_file,) = tmp_path.rglob("*.pdf")

    # Changing requirements schedules a real scoring request in Postgres.
    updated = _json(await recruiter.patch(job_url, json={"required_skills": ["Python", "FastAPI"]}))
    assert updated["scoring_status"] == "rescoring"
    score = await _wait_for_status(
        recruiter, f"{application_url}/score", "scored", pending={"pending", "rescoring"}
    )
    ranking_url = f"{job_url}/ranked-candidates"
    (ranked,) = _json(await recruiter.get(ranking_url))["ranked"]["items"]
    assert ranked["application_id"] == application["id"]
    assert 0 < ranked["score"] == score["score"] <= 100

    stage_url = f"{application_url}/stage"
    moved = _json(await recruiter.post(stage_url, json={"stage_id": stages["screening"]}))
    assert moved["stage_id"] == stages["screening"] and moved["status"] == "active"
    reason = "relevant_experience"
    rejected = _json(
        await recruiter.post(stage_url, json={"stage_id": stages["rejected"], "reason": reason})
    )
    assert rejected["stage_id"] == stages["rejected"] and rejected["status"] == "rejected"
    assert rejected["rejection_reason"] == reason

    export = await admin.get(f"{candidate_url}/export")
    bundle = _json(export)
    assert export.headers["cache-control"] == "no-store"
    assert bundle["profile"]["id"] == candidate["id"]
    assert bundle["parsed_data"] == profile
    assert [item["id"] for item in bundle["cv_documents"]] == [document["id"]]
    (exported_application,) = bundle["applications"]
    assert exported_application["id"] == application["id"]
    assert [item["to_stage_id"] for item in exported_application["stage_history"]] == [
        stages["applied"],
        stages["screening"],
        stages["rejected"],
    ]
    (exported_score,) = exported_application["scores"]
    assert exported_score["id"] == score["id"]

    deletion = await admin.delete(candidate_url)
    assert deletion.status_code in (202, 204), deletion.text
    deletion_url = f"{candidate_url}/deletion"
    completed = await _wait_for_status(
        admin, deletion_url, "completed", pending={"pending", "retrying"}
    )
    if deletion.status_code == 202:
        assert deletion.headers["location"] == deletion_url
        assert completed["id"] == deletion.json()["id"]
    assert not storage_file.exists()
    for url in (
        candidate_url,
        f"{document_url}/download",
        application_url,
        f"{candidate_url}/export",
    ):
        assert (await admin.get(url)).status_code == 404, url
    rankings = _json(await recruiter.get(ranking_url))
    assert all(
        not rankings[group]["items"] for group in ("ranked", "needs_manual_review", "unranked")
    )

    audit = _json(await admin.get("/api/v1/audit/events", params={"entity": "candidate"}))
    recorded = {
        event["action"] for event in audit["items"] if event["target_id"] == candidate["id"]
    }
    assert {"export_candidate", "delete_candidate"} <= recorded
