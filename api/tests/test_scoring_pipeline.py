"""B-18: versioned application scoring and safe publication."""

import asyncio
import uuid
from collections.abc import Callable
from dataclasses import replace
from datetime import timedelta
from threading import Barrier, Event
from typing import Any
from unittest.mock import Mock

import pytest
from arq import Retry
from ats_scoring import EMBEDDING_MODEL_VERSION, MODEL_VERSION, ScoreExplanation
from ats_scoring.config import DEFAULT_CONFIG
from ats_scoring.schema import ScoreResult, load_model_card, load_score_explanation_schema
from httpx import AsyncClient
from jsonschema import Draft202012Validator
from pydantic import ValidationError
from sqlalchemy import Engine, func, select, update
from sqlalchemy.orm import Session, sessionmaker

from app.models.application import Application
from app.models.application_score import ApplicationScore
from app.models.candidate import Candidate
from app.models.cv_document import CvDocument
from app.models.job import Job
from app.models.job_rescore import JobRescore
from app.models.pipeline_stage import PipelineStage
from app.models.user import User
from app.services import embedding_pipeline, rescoring
from app.services import scoring_pipeline as pipeline
from app.services.candidate_deletion import request_candidate_deletion
from app.services.job_queue import SCORE_JOB
from app.services.scorer_models import register_hybrid
from app.worker import WorkerSettings
from scripts import rescore


def _job(db: Session, org_id: uuid.UUID) -> Job:
    job = Job(org_id=org_id, title="Engineer", description="Build Python services")
    db.add(job)
    db.flush()
    return job


def _application(
    db: Session,
    job: Job,
    *,
    status: str | None = "parsed",
    confidence: float = 1.0,
    profile: dict[str, Any] | None = None,
    embedding_version: str | None = None,
) -> Application:
    suffix = uuid.uuid4().hex
    email = f"{suffix}@example.com"
    candidate = Candidate(
        org_id=job.org_id,
        full_name="Jane Example",
        email=email,
        parsed_data=profile
        if profile is not None
        else {
            "schema_version": "1.1",
            "source": "parser",
            "contact": {"name": "Jane Example", "email": email},
            "skills": [{"raw": "Python", "normalized": "Python"}],
            "confidence": {"/skills/0/raw": confidence},
        },
        embedding_ready=True,
        embedding=_vector() if embedding_version else None,
        embedding_model_version=embedding_version,
    )
    db.add(candidate)
    db.flush()
    if status is not None:
        db.add(
            CvDocument(
                org_id=job.org_id,
                candidate_id=candidate.id,
                storage_key=f"{suffix}.pdf",
                original_filename="resume.pdf",
                content_type="application/pdf",
                size_bytes=100,
                sha256="a" * 64,
                status=status,
            )
        )
    stage_id = db.scalars(
        select(PipelineStage.id).where(
            PipelineStage.org_id == job.org_id, PipelineStage.stage_type == "applied"
        )
    ).one()
    application = Application(
        org_id=job.org_id, job_id=job.id, candidate_id=candidate.id, stage_id=stage_id
    )
    db.add(application)
    db.commit()
    return application


def _vector() -> list[float]:
    return [1.0] + [0.0] * (DEFAULT_CONFIG.embedding.dimensions - 1)


def _history(db: Session, application: Application) -> list[ApplicationScore]:
    db.expire_all()
    return list(
        db.scalars(
            select(ApplicationScore)
            .where(ApplicationScore.application_id == application.id)
            .order_by(ApplicationScore.computed_at)
        )
    )


def _make_due(db: Session) -> None:
    db.execute(update(JobRescore).values(run_after=func.now()))
    db.commit()


async def test_job_edit_coalesces_work_and_keeps_edit_during_inference(
    async_client: AsyncClient,
    db_engine: Engine,
    committed_db: Session,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(rescoring.settings, "ATS_EMBEDDING_MODEL_DIR", "")
    admin = create_user()
    login_as(admin)
    job = _job(committed_db, admin.org_id)
    application = _application(committed_db, job)
    url = f"/api/v1/jobs/{job.id}"
    sessions = sessionmaker(bind=db_engine)
    assert pipeline.score_job_applications(sessions, admin.org_id, job.id) == 1
    [original] = _history(committed_db, application)
    original_id = original.id
    ready = (await async_client.get(url)).json()
    assert ready["scoring_status"] == "ready"

    assert (await async_client.patch(url, json={"location": "Remote"})).json()[
        "scoring_status"
    ] == "ready"
    for edit in ({"description": "Build Go services"}, {"required_skills": ["Go"]}):
        response = await async_client.patch(url, json=edit)
        assert response.status_code == 200, response.text
        assert response.json()["scoring_status"] == "rescoring"
        assert response.json()["scores_computed_at"] == ready["scores_computed_at"]
    listing = (await async_client.get("/api/v1/jobs")).json()
    assert listing["items"] == [response.json()]
    [request_id] = committed_db.scalars(select(JobRescore.request_id)).all()
    assert (await async_client.patch(url, json={"required_skills": ["Go"]})).status_code == 200
    assert committed_db.scalars(select(JobRescore.request_id)).one() == request_id

    worker = next(
        task.coroutine for task in WorkerSettings.cron_jobs if task.job_id == "rescore_pending"
    )
    ctx = {"sessions": sessions}
    assert await worker(ctx) == 0  # The debounce delay has not elapsed.
    _make_due(committed_db)

    started, release = Event(), Event()
    actual = pipeline.score_batch

    def pause_inference(*args: Any, **kwargs: Any) -> list[ScoreResult | None]:
        started.set()
        assert release.wait(5)
        return actual(*args, **kwargs)

    with monkeypatch.context() as paused:
        paused.setattr(pipeline, "score_batch", pause_inference)
        first = asyncio.create_task(worker(ctx))
        try:
            assert await asyncio.to_thread(started.wait, 5)
            edit = await async_client.patch(url, json={"min_experience_years": 6})
            assert edit.json()["scoring_status"] == "rescoring"
            [next_id] = committed_db.scalars(select(JobRescore.request_id)).all()
            assert next_id != request_id
            _make_due(committed_db)
            assert await worker(ctx) == 0
            committed_db.execute(
                update(JobRescore).values(run_after=func.now() + timedelta(seconds=30))
            )
            committed_db.commit()
        finally:
            release.set()
            assert await first == 0

    assert [row.id for row in _history(committed_db, application)] == [original_id]
    _make_due(committed_db)
    assert await worker(ctx) == 1
    assert await worker(ctx) == 0
    previous, current = _history(committed_db, application)
    assert previous.id == original_id and not previous.is_current
    assert current.is_current and current.computed_at > previous.computed_at
    latest = (await async_client.get(url)).json()
    assert latest["scoring_status"] == "ready"
    assert latest["scores_computed_at"] > ready["scores_computed_at"]


async def test_profile_correction_rescores_only_the_candidates_applications(
    db_engine: Engine,
    committed_db: Session,
    async_client: AsyncClient,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(rescoring.settings, "ATS_EMBEDDING_MODEL_DIR", "")
    admin = create_user()
    login_as(admin)
    first, second, unrelated = (_job(committed_db, admin.org_id) for _ in range(3))
    changed = _application(committed_db, first)
    unchanged = _application(committed_db, first)
    also_changed = Application(
        org_id=admin.org_id,
        job_id=second.id,
        candidate_id=changed.candidate_id,
        stage_id=changed.stage_id,
    )
    committed_db.add(also_changed)
    committed_db.commit()
    sessions = sessionmaker(bind=db_engine)
    assert pipeline.score_job_applications(sessions, admin.org_id, first.id) == 2
    assert pipeline.score_job_applications(sessions, admin.org_id, second.id) == 1

    url = f"/api/v1/candidates/{changed.candidate_id}/parsed-profile"
    correction = {"skills": [{"raw": "Go", "normalized": "Go"}]}
    response = await async_client.patch(url, json=correction)
    assert response.status_code == 200, response.text
    assert set(committed_db.scalars(select(JobRescore.job_id))) == {first.id, second.id}
    unrelated_response = await async_client.get(f"/api/v1/jobs/{unrelated.id}")
    assert unrelated_response.json()["scoring_status"] == "idle"
    _make_due(committed_db)
    assert await rescoring.rescore_pending({"sessions": sessions}) == 2
    assert len(_history(committed_db, changed)) == len(_history(committed_db, also_changed)) == 2
    assert len(_history(committed_db, unchanged)) == 1
    assert (await async_client.patch(url, json=correction)).status_code == 200
    assert committed_db.scalars(select(JobRescore.job_id)).all() == []


async def test_model_rescore_schedules_open_jobs_and_waits_for_matching_worker(
    db_engine: Engine,
    committed_db: Session,
    create_user: Callable[..., User],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(rescoring.settings, "ATS_EMBEDDING_MODEL_DIR", "")
    org_id = create_user().org_id
    opened, closed = (_job(committed_db, org_id) for _ in range(2))
    opened.status, closed.status = "open", "closed"
    application = _application(committed_db, opened)
    closed_application = _application(committed_db, closed)
    sessions = sessionmaker(bind=db_engine)
    for job in (opened, closed):
        assert pipeline.score_job_applications(sessions, org_id, job.id) == 1
    previous_score_ids = []
    for item in (application, closed_application):
        [score] = _history(committed_db, item)
        previous_score_ids.append(score.id)
        score.model_version = "previous-model"
        score.explanation = {**score.explanation, "model_version": "previous-model"}
        committed_db.commit()

    monkeypatch.setattr(rescore, "SessionLocal", sessions)
    assert rescore.main([]) == rescore.main([]) == 0
    [job_id, version] = committed_db.execute(
        select(JobRescore.job_id, JobRescore.model_version)
    ).one()
    assert (job_id, version) == (opened.id, MODEL_VERSION)
    _make_due(committed_db)
    with monkeypatch.context() as older_worker:
        older_worker.setattr(rescoring, "MODEL_VERSION", "previous-model")
        assert await rescoring.rescore_pending({"sessions": sessions}) == 0
    assert await rescoring.rescore_pending({"sessions": sessions}) == 1
    previous, current = _history(committed_db, application)
    assert previous.id == previous_score_ids[0] and not previous.is_current
    assert current.model_version == MODEL_VERSION and current.is_current
    [closed_score] = _history(committed_db, closed_application)
    assert closed_score.id == previous_score_ids[1] and closed_score.is_current


async def test_model_activation_replaces_in_flight_work_and_preserves_score_versions(
    async_client: AsyncClient,
    db_engine: Engine,
    committed_db: Session,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    admin, other_admin = create_user(), create_user()
    recruiter = create_user("recruiter", org_id=admin.org_id)
    job = _job(committed_db, admin.org_id)
    job.status = "open"
    job.required_skills = ["Python"]
    closed = _job(committed_db, admin.org_id)
    closed.status = "closed"
    unrelated = _job(committed_db, other_admin.org_id)
    unrelated.status = "open"
    application = _application(committed_db, job)
    review = _application(committed_db, job, status="needs_review")
    config = replace(
        DEFAULT_CONFIG,
        weights={name: float(name == "skill_overlap") for name in DEFAULT_CONFIG.weights},
    )
    variant = register_hybrid(committed_db, admin.org_id, config)
    assert register_hybrid(committed_db, admin.org_id, config).version == variant.version
    version, config_hash = variant.version, variant.config_hash
    committed_db.commit()
    sessions = sessionmaker(bind=db_engine)
    assert pipeline.score_job_applications(sessions, admin.org_id, job.id) == 2
    [original] = _history(committed_db, application)
    assert original.model_version == MODEL_VERSION and original.score < 100

    url = "/api/v1/scorer-models"
    assert (await async_client.get(f"{url}/evaluation")).status_code == 401
    login_as(recruiter)
    assert (await async_client.put(f"{url}/active", json={"version": version})).status_code == 403
    assert (await async_client.get(f"{url}/evaluation")).json() == load_model_card()
    login_as(other_admin)
    assert (await async_client.put(f"{url}/active", json={"version": version})).status_code == 404
    login_as(admin)
    assert (await async_client.get(url)).json()[1] == {
        "version": version,
        "type": "hybrid",
        "config_hash": config_hash,
        "active": False,
    }

    job.description = "Provide Python support"
    committed_db.commit()
    actual = pipeline.score_batch
    started, release = Event(), Event()

    def pause_inference(*args: Any, **kwargs: Any) -> list[ScoreResult | None]:
        started.set()
        assert release.wait(10)
        return actual(*args, **kwargs)

    monkeypatch.setattr(pipeline, "score_batch", pause_inference)
    task = asyncio.create_task(
        pipeline.score_job({"sessions": sessions}, str(admin.org_id), str(job.id), MODEL_VERSION)
    )
    try:
        assert await asyncio.to_thread(started.wait, 10)
        changed = await async_client.put(f"{url}/active", json={"version": version})
        assert changed.status_code == 200, changed.text
        assert changed.json() == {
            "model": {
                "version": version,
                "type": "hybrid",
                "config_hash": config_hash,
                "active": True,
            },
            "jobs_scheduled": 1,
        }
    finally:
        release.set()
    assert await task == 0
    monkeypatch.setattr(pipeline, "score_batch", actual)
    [request] = committed_db.scalars(select(JobRescore)).all()
    assert (request.job_id, request.model_version) == (job.id, version)
    request_id = request.request_id
    repeated = await async_client.put(f"{url}/active", json={"version": version})
    assert repeated.json()["jobs_scheduled"] == 0
    assert committed_db.scalar(select(JobRescore.request_id)) == request_id

    ranking_url = f"/api/v1/jobs/{job.id}/ranked-candidates"
    ranking = (await async_client.get(ranking_url)).json()
    [stale] = ranking["unranked"]["items"]
    assert (stale["status"], stale["model_version"]) == ("rescoring", MODEL_VERSION)
    monkeypatch.setattr(rescoring.settings, "ATS_EMBEDDING_MODEL_DIR", "")
    _make_due(committed_db)
    assert await rescoring.rescore_pending({"sessions": sessions}) == 2
    previous, current = _history(committed_db, application)
    assert previous.model_version == MODEL_VERSION and not previous.is_current
    assert current.is_current and current.score == 100
    assert current.explanation["model_version"] == current.model_version == version
    assert _history(committed_db, review)[-1].model_version == version
    ranking = (await async_client.get(ranking_url)).json()
    [ranked] = ranking["ranked"]["items"]
    assert (ranked["status"], ranked["model_version"]) == ("scored", version)

    switched_back = await async_client.put(f"{url}/active", json={"version": MODEL_VERSION})
    assert switched_back.json()["jobs_scheduled"] == 1
    _make_due(committed_db)
    assert await rescoring.rescore_pending({"sessions": sessions}) == 2
    history = _history(committed_db, application)
    assert [score.model_version for score in history] == [MODEL_VERSION, version, MODEL_VERSION]
    assert [score.is_current for score in history] == [False, False, True]


async def test_late_embedding_rescores_an_outcome_after_fallback(
    db_engine: Engine,
    committed_db: Session,
    create_user: Callable[..., User],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(rescoring.settings, "ATS_EMBEDDING_MODEL_DIR", "/model")
    embedder = Mock()
    embedder.embed_jobs.return_value = [_vector()]
    monkeypatch.setattr(embedding_pipeline, "_embedder", lambda: embedder)
    org_id = create_user().org_id
    job = _job(committed_db, org_id)
    application = _application(committed_db, job, embedding_version=EMBEDDING_MODEL_VERSION)
    assert rescoring.schedule_rescores(committed_db, select(Job.id).where(Job.id == job.id)) == 1
    _make_due(committed_db)
    sessions = sessionmaker(bind=db_engine)
    ctx = {"sessions": sessions}
    assert await rescoring.rescore_pending(ctx) == 0
    committed_db.execute(update(JobRescore).values(wait_for_embeddings_until=func.now()))
    committed_db.commit()
    assert await rescoring.rescore_pending(ctx) == 1
    [fallback] = _history(committed_db, application)
    assert ScoreExplanation.model_validate(fallback.explanation).components[1].score is None

    assert embedding_pipeline.embed_batch(sessions, "jobs").written == 1
    _make_due(committed_db)
    assert await rescoring.rescore_pending(ctx) == 1
    previous, current = _history(committed_db, application)
    assert not previous.is_current and current.is_current
    assert ScoreExplanation.model_validate(current.explanation).components[1].score == 100


async def test_registered_task_scores_a_job_and_sets_needs_review(
    db_engine: Engine,
    committed_db: Session,
    create_user: Callable[..., User],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    org = create_user().org_id
    job = _job(committed_db, org)
    job.embedding = _vector()
    job.embedding_model_version = EMBEDDING_MODEL_VERSION
    scored = _application(committed_db, job, embedding_version=EMBEDDING_MODEL_VERSION)
    stale = _application(committed_db, job, embedding_version="older-model")
    failed = _application(committed_db, job, status="failed")
    low = _application(committed_db, job, confidence=0.4)
    empty = _application(committed_db, job, status=None, profile={"skills": []})

    actual = pipeline.score_batch
    calls = []

    def record(*args: Any, **kwargs: Any) -> list[ScoreResult | None]:
        calls.append((args, kwargs))
        return actual(*args, **kwargs)

    monkeypatch.setattr(pipeline, "score_batch", record)
    worker_task = next(fn for fn in WorkerSettings.functions if fn.name == SCORE_JOB)
    assert worker_task.max_tries == 5
    task = worker_task.coroutine
    ctx = {"sessions": sessionmaker(bind=db_engine)}
    with pytest.raises(TypeError, match="model_version"):
        await task(ctx, str(org), str(job.id))
    with monkeypatch.context() as older_worker:
        older_worker.setattr(pipeline, "MODEL_VERSION", "older-scorer")
        with pytest.raises(Retry) as retry:
            await task(ctx, str(org), str(job.id), MODEL_VERSION)
        assert retry.value.defer_score == 30_000
    assert await task(ctx, str(org), str(job.id), MODEL_VERSION) == 5
    assert await task(ctx, str(org), str(job.id), MODEL_VERSION) == 0
    [(args, kwargs)] = calls
    assert len(args[1]) == 3
    assert sum(vector is not None for vector in kwargs["candidate_embeddings"]) == 1
    assert kwargs["job_embedding"] == tuple(_vector())

    validator = Draft202012Validator(load_score_explanation_schema())
    for application, embedding_score in ((scored, 100.0), (stale, None)):
        [row] = _history(committed_db, application)
        assert row.status == "scored" and row.is_current
        assert row.score is not None
        validator.validate(row.explanation)
        explanation = ScoreExplanation.model_validate(row.explanation)
        assert (float(row.score), row.band, row.model_version) == (
            explanation.total,
            explanation.band,
            MODEL_VERSION,
        )
        assert explanation.model_version == MODEL_VERSION
        assert explanation.components[1].score == embedding_score
    for application in (failed, low, empty):
        [row] = _history(committed_db, application)
        assert row.status == "needs_review" and row.is_current
        assert row.score is row.band is row.explanation is None


@pytest.mark.parametrize("status", ["queued", "extracting", "extracted"])
async def test_processing_cv_waits_until_parsed_before_writing_an_outcome(
    status: str,
    db_engine: Engine,
    committed_db: Session,
    create_user: Callable[..., User],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(rescoring.settings, "ATS_EMBEDDING_MODEL_DIR", "")
    org = create_user().org_id
    job = _job(committed_db, org)
    application = _application(committed_db, job, status=status)
    sessions = sessionmaker(bind=db_engine)

    assert pipeline.score_job_applications(sessions, org, job.id) == 0
    assert _history(committed_db, application) == []
    assert rescoring.schedule_rescores(committed_db, select(Job.id).where(Job.id == job.id)) == 1
    _make_due(committed_db)
    ctx = {"sessions": sessions}
    assert await rescoring.rescore_pending(ctx) == 0
    assert committed_db.scalars(select(JobRescore.job_id)).one() == job.id

    document = committed_db.scalars(
        select(CvDocument).where(CvDocument.candidate_id == application.candidate_id)
    ).one()
    document.status = "parsed"
    _make_due(committed_db)
    assert await rescoring.rescore_pending(ctx) == 1
    assert committed_db.scalars(select(JobRescore.job_id)).all() == []
    [row] = _history(committed_db, application)
    assert row.status == "scored" and row.is_current


async def test_concurrent_retries_keep_one_current_row_and_reverts_keep_history(
    db_engine: Engine,
    committed_db: Session,
    create_user: Callable[..., User],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    org = create_user().org_id
    job = _job(committed_db, org)
    application = _application(committed_db, job)
    sessions = sessionmaker(bind=db_engine)
    actual = pipeline.score_batch
    barrier = Barrier(2, timeout=10)

    def parallel(*args: Any, **kwargs: Any) -> list[ScoreResult | None]:
        barrier.wait()
        return actual(*args, **kwargs)

    monkeypatch.setattr(pipeline, "score_batch", parallel)
    results = await asyncio.gather(
        pipeline.score_job({"sessions": sessions}, str(org), str(job.id), MODEL_VERSION),
        pipeline.score_job({"sessions": sessions}, str(org), str(job.id), MODEL_VERSION),
    )
    assert sorted(results) == [0, 1]
    monkeypatch.setattr(pipeline, "score_batch", actual)

    for requirements in (["Rust"], []):
        job.required_skills = requirements
        committed_db.commit()
        assert pipeline.score_job_applications(sessions, org, job.id) == 1
    first, second, third = _history(committed_db, application)
    assert [first.is_current, second.is_current, third.is_current] == [False, False, True]
    assert first.score == third.score != second.score
    assert first.inputs_hash == third.inputs_hash != second.inputs_hash
    assert first.explanation == third.explanation


def test_inference_cannot_publish_over_a_new_parse(
    db_engine: Engine,
    committed_db: Session,
    create_user: Callable[..., User],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    org = create_user().org_id
    job = _job(committed_db, org)
    changed = _application(committed_db, job)
    steady = _application(committed_db, job)
    sessions = sessionmaker(bind=db_engine)
    actual = pipeline.score_batch

    def change_parse(*args: Any, **kwargs: Any) -> list[ScoreResult | None]:
        with sessions.begin() as db:
            document = db.scalars(
                select(CvDocument).where(CvDocument.candidate_id == changed.candidate_id)
            ).one()
            document.status = "needs_review"
        return actual(*args, **kwargs)

    monkeypatch.setattr(pipeline, "score_batch", change_parse)
    assert pipeline.score_job_applications(sessions, org, job.id) == 1
    assert not _history(committed_db, changed)
    assert _history(committed_db, steady)[0].status == "scored"
    assert pipeline.score_job_applications(sessions, org, job.id) == 1
    assert _history(committed_db, changed)[0].status == "needs_review"


def test_deletion_during_scoring_does_not_publish_erased_application_scores(
    db_engine: Engine,
    committed_db: Session,
    create_user: Callable[..., User],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    admin = create_user()
    job = _job(committed_db, admin.org_id)
    erased = _application(committed_db, job)
    kept = _application(committed_db, job)
    sessions = sessionmaker(bind=db_engine)
    actual = pipeline.score_batch

    def delete_during_inference(*args: Any, **kwargs: Any) -> list[ScoreResult | None]:
        results = actual(*args, **kwargs)
        with sessions.begin() as db:
            assert (
                request_candidate_deletion(db, admin.org_id, erased.candidate_id, actor_id=admin.id)
                is not None
            )
        return results

    monkeypatch.setattr(pipeline, "score_batch", delete_during_inference)
    assert pipeline.score_job_applications(sessions, admin.org_id, job.id) == 1
    assert committed_db.scalars(select(ApplicationScore.application_id)).all() == [kept.id]
    assert _history(committed_db, kept)[0].status == "scored"


def test_invalid_explanation_cannot_replace_current_score(
    db_engine: Engine,
    committed_db: Session,
    create_user: Callable[..., User],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    org = create_user().org_id
    job = _job(committed_db, org)
    application = _application(committed_db, job)
    sessions = sessionmaker(bind=db_engine)
    assert pipeline.score_job_applications(sessions, org, job.id) == 1
    current_id = _history(committed_db, application)[0].id
    actual = pipeline.score_batch

    def invalid(*args: Any, **kwargs: Any) -> list[ScoreResult | None]:
        results = actual(*args, **kwargs)
        assert results[0] is not None
        del results[0]["explanation"]["summary"]
        return results

    monkeypatch.setattr(pipeline, "score_batch", invalid)
    log_error = Mock()
    monkeypatch.setattr(pipeline.logger, "error", log_error)
    job.required_skills = ["Rust"]
    committed_db.commit()
    with pytest.raises(ValidationError, match="summary"):
        pipeline.score_job_applications(sessions, org, job.id)
    log_error.assert_called_once_with(
        "Invalid score explanation for job_id=%s application_id=%s", job.id, application.id
    )
    [row] = _history(committed_db, application)
    assert row.id == current_id and row.is_current
