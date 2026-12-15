"""Candidates CRUD endpoint tests."""

import hashlib
import logging
import uuid
from collections import Counter
from collections.abc import Callable
from datetime import datetime
from pathlib import Path
from typing import Any

import pymupdf
import pytest
from ats_scoring import MODEL_VERSION
from ats_scoring.parsed_cv import Contact, ParsedCV, Skill
from httpx import AsyncClient
from sqlalchemy import and_, or_, select, text
from sqlalchemy.orm import Session, sessionmaker

from app.models.application import Application
from app.models.application_score import ApplicationScore
from app.models.application_stage_history import ApplicationStageHistory
from app.models.audit_event import AuditEvent
from app.models.candidate import Candidate
from app.models.candidate_deletion import CandidateDeletion
from app.models.consent_record import ConsentRecord
from app.models.cv_document import CvDocument
from app.models.decision_event import DecisionEvent
from app.models.score import Score
from app.models.user import User
from app.services import cv_extraction
from app.services.candidate_deletion import purge_candidate_files
from app.services.pdf_text import ExtractionResult, PdfExtractionError
from app.services.scoring_pipeline import score_job
from app.services.storage import LocalDiskStorage, Storage

CANDIDATES_URL = "/api/v1/candidates"
JOBS_URL = "/api/v1/jobs"
APPLICATIONS_URL = "/api/v1/applications"

CANDIDATE_PAYLOAD: dict[str, Any] = {
    "full_name": "Alex Mercer",
    "email": "alex.mercer@example.com",
    "phone": "+1-555-0199",
    "location": "Bucharest",
}
CONSENT_AT = "2026-10-01T09:00:00Z"


async def _create_candidate(client: AsyncClient, **overrides: Any) -> dict[str, Any]:
    response = await client.post(CANDIDATES_URL, json={**CANDIDATE_PAYLOAD, **overrides})
    assert response.status_code == 201, response.text
    data: dict[str, Any] = response.json()
    return data


def _candidate_events(db: Session, candidate_id: str) -> list[AuditEvent]:
    return (
        db.query(AuditEvent)
        .filter(
            or_(
                and_(
                    AuditEvent.target_entity == "candidate",
                    AuditEvent.target_id == uuid.UUID(candidate_id),
                ),
                AuditEvent.details["candidate_id"].astext == candidate_id,
            )
        )
        .order_by(AuditEvent.created_at)
        .all()
    )


@pytest.mark.asyncio
async def test_create_candidate(
    async_client: AsyncClient,
    committed_db: Session,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
) -> None:
    """A candidate lands in the caller's org without consent and is audited without PII."""
    recruiter = create_user("recruiter")
    login_as(recruiter)

    candidate = await _create_candidate(async_client)

    assert candidate["org_id"] == str(recruiter.org_id)
    assert {k: candidate[k] for k in CANDIDATE_PAYLOAD} == CANDIDATE_PAYLOAD
    assert candidate["consent_given_at"] is None
    assert candidate["parsed_data"] == {}
    assert candidate["cv_file_path"] is None
    assert candidate["created_at"] and candidate["updated_at"]

    (event,) = _candidate_events(committed_db, candidate["id"])
    assert event.action == "create_candidate"
    assert event.org_id == recruiter.org_id
    assert event.user_id == recruiter.id
    assert event.details == {"consent_given": False}


@pytest.mark.asyncio
async def test_create_candidate_with_consent_and_minimal_fields(
    async_client: AsyncClient,
    committed_db: Session,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
) -> None:
    """Only name and email are required; consent_given_at is stored when sent."""
    login_as(create_user("admin"))

    candidate = await _create_candidate(async_client, consent_given_at=CONSENT_AT)
    assert datetime.fromisoformat(candidate["consent_given_at"]) == datetime.fromisoformat(
        CONSENT_AT
    )
    (event,) = _candidate_events(committed_db, candidate["id"])
    assert event.details == {"consent_given": True}

    response = await async_client.post(
        CANDIDATES_URL, json={"full_name": "Minimal", "email": "Minimal@Example.com"}
    )
    assert response.status_code == 201
    minimal = response.json()
    assert minimal["email"] == "minimal@example.com"
    assert minimal["phone"] is None
    assert minimal["location"] is None
    assert minimal["consent_given_at"] is None


@pytest.mark.asyncio
async def test_create_candidate_validation_and_duplicates(
    async_client: AsyncClient,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
) -> None:
    """Bad payloads are 422; repeated emails create separate records with warnings."""
    login_as(create_user("recruiter"))

    bad_payloads: list[dict[str, Any]] = [
        {"email": "no-name@example.com"},
        {"full_name": "No Email"},
        {**CANDIDATE_PAYLOAD, "full_name": ""},
        {**CANDIDATE_PAYLOAD, "email": "not-an-email"},
        {**CANDIDATE_PAYLOAD, "consent_given_at": "yesterday"},
        {**CANDIDATE_PAYLOAD, "consent_given_at": "2026-10-01T09:00:00"},  # no timezone
    ]
    for bad in bad_payloads:
        assert (await async_client.post(CANDIDATES_URL, json=bad)).status_code == 422, bad

    first = await _create_candidate(async_client)
    assert first["possible_duplicates"] == []
    for email in (CANDIDATE_PAYLOAD["email"], CANDIDATE_PAYLOAD["email"].upper()):
        response = await async_client.post(
            CANDIDATES_URL, json={**CANDIDATE_PAYLOAD, "email": email}
        )
        assert response.status_code == 201
        assert response.json()["id"] != first["id"]
        assert any(
            match["candidate_id"] == first["id"] and "email" in match["matched_on"]
            for match in response.json()["possible_duplicates"]
        )
    assert (await async_client.get(CANDIDATES_URL)).json()["pagination"]["total_items"] == 3


@pytest.mark.asyncio
async def test_candidates_require_authentication(async_client: AsyncClient) -> None:
    """Every candidates endpoint rejects anonymous callers."""
    candidate_url = f"{CANDIDATES_URL}/{uuid.uuid4()}"
    responses = [
        await async_client.get(CANDIDATES_URL),
        await async_client.post(CANDIDATES_URL, json=CANDIDATE_PAYLOAD),
        await async_client.get(candidate_url),
        await async_client.patch(candidate_url, json={"full_name": "x"}),
        await async_client.delete(candidate_url),
    ]
    assert [r.status_code for r in responses] == [401] * len(responses)


@pytest.mark.asyncio
async def test_candidate_roles(
    async_client: AsyncClient,
    committed_db: Session,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
) -> None:
    """Viewers cannot read candidates outside their shortlist or make writes."""
    recruiter = create_user("recruiter")
    viewer = create_user("viewer", org_id=recruiter.org_id)

    login_as(recruiter)
    candidate = await _create_candidate(async_client)
    candidate_url = f"{CANDIDATES_URL}/{candidate['id']}"
    assert (await async_client.delete(candidate_url)).status_code == 403

    login_as(viewer)
    listing = await async_client.get(CANDIDATES_URL)
    assert listing.status_code == 200
    assert listing.json()["items"] == []
    assert (await async_client.get(candidate_url)).status_code == 404

    writes = [
        await async_client.post(CANDIDATES_URL, json={**CANDIDATE_PAYLOAD, "email": "v@x.io"}),
        await async_client.patch(candidate_url, json={"full_name": "Hacked"}),
        await async_client.delete(candidate_url),
    ]
    assert [r.status_code for r in writes] == [403] * len(writes)

    login_as(recruiter)
    assert (await async_client.get(candidate_url)).json() == candidate
    assert [e.action for e in _candidate_events(committed_db, candidate["id"])] == [
        "create_candidate"
    ]
    assert (await async_client.get(CANDIDATES_URL)).json()["pagination"]["total_items"] == 1


@pytest.mark.asyncio
async def test_get_candidate_not_found(
    async_client: AsyncClient,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
) -> None:
    """Unknown IDs are 404 and malformed IDs are 422."""
    login_as(create_user("admin"))

    assert (await async_client.get(f"{CANDIDATES_URL}/{uuid.uuid4()}")).status_code == 404
    assert (await async_client.get(f"{CANDIDATES_URL}/not-a-uuid")).status_code == 422


@pytest.mark.asyncio
async def test_update_candidate(
    async_client: AsyncClient,
    committed_db: Session,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
) -> None:
    """PATCH changes only the sent fields, can set and clear consent, and audits field names."""
    recruiter = create_user("recruiter")
    login_as(recruiter)
    candidate = await _create_candidate(async_client)
    other = await _create_candidate(async_client, email="other@example.com")
    candidate_url = f"{CANDIDATES_URL}/{candidate['id']}"

    response = await async_client.patch(
        candidate_url,
        json={"full_name": "Alexander Mercer", "phone": None, "consent_given_at": CONSENT_AT},
    )
    assert response.status_code == 200
    updated = response.json()
    assert updated["full_name"] == "Alexander Mercer"
    assert updated["phone"] is None
    assert datetime.fromisoformat(updated["consent_given_at"]) == datetime.fromisoformat(CONSENT_AT)
    assert updated["email"] == candidate["email"]
    assert updated["location"] == candidate["location"]
    assert updated["updated_at"] >= candidate["updated_at"]

    events = _candidate_events(committed_db, candidate["id"])
    assert [e.action for e in events] == ["create_candidate", "update_candidate"]
    assert events[1].details == {"changed_fields": ["consent_given_at", "full_name", "phone"]}
    assert events[1].user_id == recruiter.id

    # Re-sending the same values is a no-op and is not audited.
    same = await async_client.patch(
        candidate_url, json={"full_name": "Alexander Mercer", "consent_given_at": CONSENT_AT}
    )
    assert same.status_code == 200
    assert len(_candidate_events(committed_db, candidate["id"])) == 2

    # Consent can be withdrawn by clearing the timestamp.
    cleared = await async_client.patch(candidate_url, json={"consent_given_at": None})
    assert cleared.json()["consent_given_at"] is None

    # Required columns cannot be nulled; a shared email produces a warning.
    assert (await async_client.patch(candidate_url, json={"full_name": None})).status_code == 422
    assert (await async_client.patch(candidate_url, json={"email": None})).status_code == 422
    shared = await async_client.patch(candidate_url, json={"email": other["email"].upper()})
    assert shared.status_code == 200
    assert shared.json()["email"] == other["email"]
    assert any(
        match["candidate_id"] == other["id"] and "email" in match["matched_on"]
        for match in shared.json()["possible_duplicates"]
    )
    assert (
        await async_client.patch(f"{CANDIDATES_URL}/{uuid.uuid4()}", json={})
    ).status_code == 404


@pytest.mark.asyncio
async def test_list_candidates_search_sort_pagination(
    async_client: AsyncClient,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
) -> None:
    """The list supports search, sorting and the spec's pagination envelope."""
    login_as(create_user("admin"))

    alice = await _create_candidate(async_client, full_name="Alice Ionescu", email="zed@a.io")
    bob = await _create_candidate(async_client, full_name="Bob Popescu", email="bob@b.io")
    carol = await _create_candidate(async_client, full_name="Carol 100%", email="carol@c.io")

    async def names(**params: Any) -> list[str]:
        response = await async_client.get(CANDIDATES_URL, params=params)
        assert response.status_code == 200, response.text
        return [item["full_name"] for item in response.json()["items"]]

    # Default order is newest first.
    assert await names() == [carol["full_name"], bob["full_name"], alice["full_name"]]

    by_name = [alice["full_name"], bob["full_name"], carol["full_name"]]
    assert await names(sort_by="full_name", sort_order="asc") == by_name
    assert await names(sort_by="full_name", sort_order="desc") == by_name[::-1]
    assert (await names(sort_by="email", sort_order="asc"))[-1] == alice["full_name"]
    assert (await async_client.get(CANDIDATES_URL, params={"sort_by": "phone"})).status_code == 422

    # Search: case-insensitive over name and email; wildcards are literal.
    assert await names(search="IONESCU") == [alice["full_name"]]
    assert await names(search="bob@b") == [bob["full_name"]]
    assert await names(search="100%") == [carol["full_name"]]
    assert await names(search="_") == []
    assert await names(search="nothing-matches") == []

    page1 = (await async_client.get(CANDIDATES_URL, params={"per_page": 2})).json()
    assert [item["full_name"] for item in page1["items"]] == [carol["full_name"], bob["full_name"]]
    assert page1["pagination"] == {
        "page": 1,
        "per_page": 2,
        "total_items": 3,
        "total_pages": 2,
        "has_next": True,
        "has_prev": False,
    }
    page2 = (await async_client.get(CANDIDATES_URL, params={"per_page": 2, "page": 2})).json()
    assert [item["full_name"] for item in page2["items"]] == [alice["full_name"]]

    for bad in ({"page": 0}, {"per_page": 0}, {"per_page": 101}):
        assert (await async_client.get(CANDIDATES_URL, params=bad)).status_code == 422


def _leak_sweep(db: Session, terms: list[str]) -> set[tuple[str, str, str | None, str]]:
    """Find sentinel text in every text-like column, including newly added columns."""
    columns = db.execute(
        text("""
            SELECT table_name, column_name FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND data_type IN ('text', 'character varying', 'jsonb')
        """)
    ).all()
    quote = db.get_bind().dialect.identifier_preparer.quote
    matches = set()
    for table, column in columns:
        hits = db.execute(
            text(f"""
                SELECT to_jsonb(entry)->>'id', term
                FROM {quote(table)} AS entry
                CROSS JOIN unnest(CAST(:terms AS text[])) AS needles(term)
                WHERE strpos(lower(CAST(entry.{quote(column)} AS text)), lower(term)) > 0
            """),
            {"terms": terms},
        )
        matches.update((table, column, row_id, term) for row_id, term in hits)
    return matches


async def _new_job(client: AsyncClient, title: str) -> str:
    response = await client.post(JOBS_URL, json={"title": title, "description": "Python"})
    assert response.status_code == 201, response.text
    job_id: str = response.json()["id"]
    return job_id


async def _apply_for_deletion_test(
    client: AsyncClient, job_id: str, candidate_id: uuid.UUID
) -> uuid.UUID:
    response = await client.post(
        APPLICATIONS_URL, json={"job_id": job_id, "candidate_id": str(candidate_id)}
    )
    assert response.status_code == 201, response.text
    return uuid.UUID(response.json()["id"])


async def _upload_for_deletion_test(
    client: AsyncClient, candidate_id: uuid.UUID, filename: str, pdf: bytes
) -> uuid.UUID:
    response = await client.post(
        f"{CANDIDATES_URL}/{candidate_id}/cv", files={"file": (filename, pdf, "application/pdf")}
    )
    assert response.status_code == 201, response.text
    return uuid.UUID(response.json()["id"])


@pytest.mark.asyncio
async def test_delete_candidate(
    deleted_ids: Callable[[], set[uuid.UUID]],
    async_client: AsyncClient,
    committed_db: Session,
    cv_storage: LocalDiskStorage,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Run PR #66's erasure checks against a fully loaded candidate and two controls."""
    caplog.set_level(logging.INFO, logger="ats")
    name = "Zelda Quintrell-Marsh"
    email = "zelda.qm.deltest@example.com"
    phone = "+40 799 000 111"
    filename = "Zelda_Quintrell-Marsh_CV.pdf"
    marker = "DELTEST-7c1f"
    kept_name = "Different Retained Candidate"
    terms = [name, email, phone, filename, marker, kept_name]
    control_pdf = (Path(__file__).parent / "fixtures" / "cvs" / "C001.pdf").read_bytes()
    with pymupdf.open() as pdf:
        page = pdf.new_page()
        page.insert_text((72, 72), f"{name}\n{email}\n{phone}\n\nSkills\nPython\n{marker}")
        private_pdf = pdf.tobytes()

    admin = create_user("admin")
    login_as(admin)
    candidate = await _create_candidate(async_client, full_name=name, email=email, phone=phone)
    kept = await _create_candidate(async_client, full_name=kept_name, email="kept@example.com")
    candidate_id, kept_id = uuid.UUID(candidate["id"]), uuid.UUID(kept["id"])
    job_id = await _new_job(async_client, "Primary Role")
    second_job_id = await _new_job(async_client, "Secondary Role")
    application_id = await _apply_for_deletion_test(async_client, job_id, candidate_id)
    other_deleted_app = await _apply_for_deletion_test(async_client, second_job_id, candidate_id)
    kept_app = await _apply_for_deletion_test(async_client, job_id, kept_id)
    failed_doc = await _upload_for_deletion_test(async_client, candidate_id, filename, private_pdf)
    parsed_doc = await _upload_for_deletion_test(async_client, candidate_id, filename, private_pdf)
    download = await async_client.get(
        f"{CANDIDATES_URL}/{candidate_id}/cv/{parsed_doc}/download",
        headers={"User-Agent": "Staff download browser"},
    )
    assert download.status_code == 200
    kept_doc = await _upload_for_deletion_test(async_client, kept_id, "kept.pdf", control_pdf)
    outsider = create_user("admin")
    login_as(outsider)
    external = await _create_candidate(async_client, full_name="Outside Candidate", email=email)
    external_id = uuid.UUID(external["id"])
    external_job = await _new_job(async_client, "Outside Role")
    external_app = await _apply_for_deletion_test(async_client, external_job, external_id)
    external_doc = await _upload_for_deletion_test(
        async_client, external_id, "outside.pdf", control_pdf
    )

    documents = {document.id: document for document in committed_db.scalars(select(CvDocument))}
    erased_keys = [documents[doc].storage_key for doc in (failed_doc, parsed_doc)]
    kept_keys = [documents[doc].storage_key for doc in (kept_doc, external_doc)]
    assert all(cv_storage.exists(key) for key in erased_keys + kept_keys)
    for control_id, doc_id in ((kept_id, kept_doc), (external_id, external_doc)):
        control = committed_db.get(Candidate, control_id)
        assert control is not None
        control.parsed_data = {"skills": ["Python"]}
        documents[doc_id].status = "parsed"
    committed_db.commit()

    ctx = {"sessions": sessionmaker(bind=committed_db.get_bind()), "storage": cv_storage}
    extract = cv_extraction._extract

    async def fail_one_extraction(storage: Storage, key: str) -> ExtractionResult:
        if key == erased_keys[0]:
            raise PdfExtractionError("invalid_pdf", f"Could not read {marker}")
        return await extract(storage, key)

    monkeypatch.setattr(cv_extraction, "_extract", fail_one_extraction)
    parsed = ParsedCV(
        schema_version="1.1",
        source="parser",
        contact=Contact(name=name, email=email, phone=phone),
        skills=[Skill(raw="Python", normalized="Python")],
        summary=f"Original {marker}",
    )

    # Extract the real PDF and exercise parser publication with a stable structured result.
    async def simulated_parse(_: str) -> ParsedCV:
        return parsed

    monkeypatch.setattr(cv_extraction, "parse_text", simulated_parse)
    assert await cv_extraction.extract_cv_text(ctx, str(failed_doc)) == "failed"
    assert await cv_extraction.extract_cv_text(ctx, str(parsed_doc)) == "parsed"
    login_as(admin)
    candidate_url = f"{CANDIDATES_URL}/{candidate_id}"
    status_url = f"{candidate_url}/deletion"
    correction = await async_client.patch(
        f"{candidate_url}/parsed-profile", json={"summary": f"Reviewed {marker}"}
    )
    assert correction.status_code == 200
    committed_db.expire_all()
    selected = committed_db.get(Candidate, candidate_id)
    other = committed_db.get(Candidate, kept_id)
    assert selected is not None and other is not None
    assert selected.raw_text is not None and marker in selected.raw_text
    assert selected.parsed_data != selected.parsed_data_original
    selected.embedding_name_aliases = [name]
    selected.protected_attributes = {"fixture": marker}
    embedding = [1.0, 0.0] + [0.0] * 382
    selected.embedding = embedding
    other.embedding = [0.0, 1.0] + [0.0] * 382
    similar = (
        select(Candidate.id)
        .where(Candidate.org_id == admin.org_id, Candidate.embedding.is_not(None))
        .order_by(Candidate.embedding.cosine_distance(embedding))
        .limit(2)
    )
    consent_id = uuid.uuid4()
    email_hash = hashlib.sha256(email.encode()).hexdigest()
    committed_db.add_all(
        [
            Score(
                org_id=admin.org_id,
                application_id=application_id,
                job_id=uuid.UUID(job_id),
                candidate_id=candidate_id,
                overall_score=71,
                semantic_score=71,
                model_version="legacy",
            ),
            ConsentRecord(
                id=consent_id,
                org_id=admin.org_id,
                candidate_id=candidate_id,
                candidate_email_hash=email_hash,
                status="granted",
                notes=f"Private consent note {marker}",
                ip_address="192.0.2.1",
                user_agent="Example browser",
            ),
        ]
    )
    committed_db.commit()
    assert committed_db.scalars(similar).all() == [candidate_id, kept_id]
    assert await score_job(ctx, str(admin.org_id), job_id, MODEL_VERSION) == 2
    assert await score_job(ctx, str(admin.org_id), second_job_id, MODEL_VERSION) == 1
    assert await score_job(ctx, str(outsider.org_id), external_job, MODEL_VERSION) == 1
    edited = await async_client.patch(f"{JOBS_URL}/{job_id}", json={"required_skills": ["Python"]})
    assert edited.status_code == 200
    assert await score_job(ctx, str(admin.org_id), job_id, MODEL_VERSION) == 2
    history = committed_db.scalars(
        select(ApplicationScore).where(ApplicationScore.application_id == application_id)
    ).all()
    assert {row.is_current for row in history} == {False, True}
    assert all(row.score is not None and row.explanation for row in history)
    stages = (await async_client.get(f"{JOBS_URL}/{job_id}/stages")).json()
    stage_ids = {stage["stage_type"]: stage["id"] for stage in stages}
    for app_id, stage_type in (
        (application_id, "screening"),
        (application_id, "interview"),
        (other_deleted_app, "rejected"),
    ):
        move = await async_client.post(
            f"{APPLICATIONS_URL}/{app_id}/stage",
            json={"stage_id": stage_ids[stage_type], "reason": "other", "note": marker},
        )
        assert move.status_code == 200
        assert move.headers["cache-control"] == "no-store"
    assert committed_db.query(DecisionEvent).count() == 3
    history_response = await async_client.get(f"{APPLICATIONS_URL}/{application_id}/history")
    assert history_response.status_code == 200
    assert history_response.headers["cache-control"] == "no-store"

    control_hits = {
        ("candidates", "email", str(external_id), email),
        ("candidates", "full_name", str(kept_id), kept_name),
    }
    before = _leak_sweep(committed_db, terms)
    assert control_hits <= before
    assert {term for _, _, _, term in before - control_hits} == set(terms) - {kept_name}
    prior_audits = {
        event.id: (event.target_entity, event.target_id, event.details.copy())
        for event in _candidate_events(committed_db, str(candidate_id))
    }

    for role in ("recruiter", "viewer"):
        login_as(create_user(role, org_id=admin.org_id))
        assert (await async_client.delete(candidate_url)).status_code == 403
        assert (await async_client.get(status_url)).status_code == 403
    login_as(admin)

    response = await async_client.delete(
        candidate_url, headers={"User-Agent": "Staff deletion browser"}
    )
    assert response.status_code == 202, response.text
    assert response.headers["Location"] == status_url
    assert response.json()["status"] == "pending"
    receipt_id = response.json()["id"]
    assert response.headers["cache-control"] == "no-store"
    for url in (candidate_url, f"{candidate_url}/cv/{parsed_doc}/download"):
        missing = await async_client.get(url)
        assert missing.status_code == 404 and missing.headers["cache-control"] == "no-store"
    listed = await async_client.get(CANDIDATES_URL)
    assert listed.headers["cache-control"] == "no-store"
    assert [item["id"] for item in listed.json()["items"]] == [str(kept_id)]
    erased_history = await async_client.get(f"{APPLICATIONS_URL}/{application_id}/history")
    assert erased_history.status_code == 404
    assert erased_history.headers["cache-control"] == "no-store"

    # All candidate data is already gone from the database, and the other candidate stays.
    assert set(committed_db.scalars(select(Candidate.id))) == {kept_id, external_id}
    assert committed_db.scalars(similar).all() == [kept_id]
    assert set(committed_db.scalars(select(CvDocument.id))) == {kept_doc, external_doc}
    assert committed_db.query(Score).count() == 0
    assert committed_db.query(DecisionEvent).count() == 0
    assert set(committed_db.scalars(select(Application.id))) == {kept_app, external_app}
    assert Counter(committed_db.scalars(select(ApplicationScore.application_id))) == {
        kept_app: 2,
        external_app: 1,
    }
    assert set(committed_db.scalars(select(ApplicationStageHistory.application_id))) == {
        kept_app,
        external_app,
    }
    retained_job = (await async_client.get(f"{JOBS_URL}/{job_id}")).json()
    kept_score_at = committed_db.scalar(
        select(ApplicationScore.computed_at).where(
            ApplicationScore.application_id == kept_app, ApplicationScore.is_current
        )
    )
    assert kept_score_at is not None
    assert datetime.fromisoformat(retained_job["scores_computed_at"]) == kept_score_at
    assert retained_job == {
        **edited.json(),
        "scores_computed_at": retained_job["scores_computed_at"],
    }
    consent = committed_db.get(ConsentRecord, consent_id)
    assert consent is not None
    assert consent.candidate_id is None and consent.candidate_email_hash == email_hash
    assert (consent.ip_address, consent.user_agent, consent.notes) == (None, None, None)

    events = _candidate_events(committed_db, str(candidate_id))
    assert {
        event.id: (event.target_entity, event.target_id, event.details)
        for event in events
        if event.action != "delete_candidate"
    } == prior_audits
    assert Counter(event.action for event in events) == {
        "create_candidate": 1,
        "upload_cv": 2,
        "download_cv": 1,
        "correct_parsed_profile": 1,
        "create_application": 2,
        "move_application_stage": 3,
        "delete_candidate": 1,
    }
    (deletion,) = (event for event in events if event.action == "delete_candidate")
    assert deletion.user_id == admin.id
    assert deletion.details == {"applications_deleted": 2, "cv_files_scheduled": 2}
    assert deletion.ip_address == "127.0.0.1"
    assert deletion.user_agent == "Staff deletion browser"
    (download_event,) = (event for event in events if event.action == "download_cv")
    assert download_event.user_id == admin.id
    assert download_event.ip_address == "127.0.0.1"
    assert download_event.user_agent == "Staff download browser"
    assert download_event.details == {"candidate_id": str(candidate_id)}
    (correction_event,) = (event for event in events if event.action == "correct_parsed_profile")
    assert correction_event.details == {"changed_fields": ["/summary"], "schema_version": "1.1"}
    assert all(
        event.details == {"candidate_id": str(candidate_id), "size_bytes": len(private_pdf)}
        for event in events
        if event.action == "upload_cv"
    )
    audit = await async_client.get("/api/v1/audit/events")
    for private in (*erased_keys, *terms[:-1]):
        assert private not in audit.text

    login_as(outsider)
    assert (await async_client.get(status_url)).status_code == 404
    assert (await async_client.delete(candidate_url)).status_code == 404
    assert (await async_client.get(f"{CANDIDATES_URL}/{external_id}")).json()["email"] == email
    login_as(admin)
    assert (await async_client.delete(candidate_url)).json()["id"] == receipt_id
    assert all(cv_storage.exists(key) for key in erased_keys)
    assert await purge_candidate_files(ctx) == 1
    assert not any(cv_storage.exists(key) for key in erased_keys)
    assert all(cv_storage.read(key) == control_pdf for key in kept_keys)
    assert (await async_client.get(status_url)).json()["status"] == "completed"
    assert (await async_client.delete(candidate_url)).status_code == 404
    [receipt] = committed_db.query(CandidateDeletion).all()
    assert receipt.storage_keys == []
    assert committed_db.query(AuditEvent).filter_by(action="delete_candidate").count() == 1
    assert _leak_sweep(committed_db, terms) == control_hits
    assert deleted_ids() == {candidate_id}
    assert "extracted:" in caplog.text
    assert all(term.casefold() not in caplog.text.casefold() for term in terms)
