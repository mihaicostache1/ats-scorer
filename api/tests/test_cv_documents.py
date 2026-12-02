"""CV upload, status and download endpoint tests, using the L-5 synthetic PDFs."""

import hashlib
import uuid
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from httpx import AsyncClient, Response
from sqlalchemy.orm import Session, sessionmaker
from starlette.routing import Mount

from app.core.config import settings
from app.main import app
from app.models.audit_event import AuditEvent
from app.models.candidate import Candidate
from app.models.candidate_deletion import CandidateDeletion
from app.models.cv_document import CvDocument
from app.models.user import User
from app.services.candidate_deletion import purge_candidate_files
from app.services.storage import LocalDiskStorage, StorageError, new_cv_storage_key
from app.worker import WorkerSettings

CANDIDATES_URL = "/api/v1/candidates"

# One CV per layout (classic, two-column, table, plain) from the L-5 generator, seed 42.
FIXTURES = Path(__file__).parent / "fixtures" / "cvs"
L5_PDFS = sorted(FIXTURES.glob("*.pdf"))
PDF_BYTES = (FIXTURES / "C001.pdf").read_bytes()


def _padded_pdf(size: int) -> bytes:
    """Bytes of exactly ``size`` that pass the content check."""
    header, trailer = b"%PDF-1.4\n", b"\n%%EOF\n"
    return header + b"0" * (size - len(header) - len(trailer)) + trailer


async def _create_candidate(client: AsyncClient) -> dict[str, Any]:
    payload = {"full_name": "Louise Vincent", "email": f"{uuid.uuid4().hex[:8]}@example.com"}
    response = await client.post(CANDIDATES_URL, json=payload)
    assert response.status_code == 201, response.text
    data: dict[str, Any] = response.json()
    return data


async def _upload(
    client: AsyncClient,
    candidate_id: str,
    data: bytes = PDF_BYTES,
    filename: str = "louise-vincent.pdf",
    content_type: str = "application/pdf",
) -> Response:
    return await client.post(
        f"{CANDIDATES_URL}/{candidate_id}/cv", files={"file": (filename, data, content_type)}
    )


def _stored_files(storage_root: Path) -> list[Path]:
    return [path for path in storage_root.rglob("*") if path.is_file()]


def _cv_events(db: Session, cv_id: str) -> list[AuditEvent]:
    return (
        db.query(AuditEvent)
        .filter(AuditEvent.target_entity == "cv_document", AuditEvent.target_id == uuid.UUID(cv_id))
        .order_by(AuditEvent.created_at)
        .all()
    )


def test_l5_fixtures_are_present() -> None:
    """The L-5 PDFs these tests rely on are in the repo."""
    assert [path.name for path in L5_PDFS] == ["C001.pdf", "C002.pdf", "C003.pdf", "C005.pdf"]


@pytest.mark.asyncio
async def test_upload_cv(
    async_client: AsyncClient,
    committed_db: Session,
    tmp_path: Path,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
) -> None:
    """An uploaded PDF is stored under a random key and recorded as queued."""
    recruiter = create_user("recruiter")
    login_as(recruiter)
    candidate = await _create_candidate(async_client)

    response = await _upload(async_client, candidate["id"])
    assert response.status_code == 201, response.text
    document = response.json()

    assert document["status"] == "queued"
    assert document["org_id"] == str(recruiter.org_id)
    assert document["candidate_id"] == candidate["id"]
    assert document["original_filename"] == "louise-vincent.pdf"
    assert document["content_type"] == "application/pdf"
    assert document["size_bytes"] == len(PDF_BYTES)
    assert document["sha256"] == hashlib.sha256(PDF_BYTES).hexdigest()
    assert document["uploaded_by"] == str(recruiter.id)
    # The storage location is never part of a response.
    assert "storage_key" not in document
    assert "cvs/" not in response.text

    # Exactly one file on disk, with the uploaded bytes, under a key that takes
    # nothing from the candidate, the document ID or the original filename.
    row = committed_db.get(CvDocument, uuid.UUID(document["id"]))
    assert row is not None
    (stored,) = _stored_files(tmp_path / "storage")
    assert stored.read_bytes() == PDF_BYTES
    assert stored.relative_to(tmp_path / "storage").as_posix() == row.storage_key
    assert row.storage_key.startswith(f"cvs/{recruiter.org_id}/")
    for leaked in ("louise", "vincent", candidate["id"], document["id"]):
        assert leaked not in row.storage_key
    assert len(stored.stem) == 64

    (event,) = _cv_events(committed_db, document["id"])
    assert event.action == "upload_cv"
    assert event.org_id == recruiter.org_id
    assert event.user_id == recruiter.id
    assert event.details == {"candidate_id": candidate["id"], "size_bytes": len(PDF_BYTES)}


@pytest.mark.asyncio
async def test_upload_every_l5_layout_and_list(
    async_client: AsyncClient,
    tmp_path: Path,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
) -> None:
    """Every L-5 layout is accepted, each upload gets its own key, and the list is newest first."""
    login_as(create_user("admin"))
    candidate = await _create_candidate(async_client)

    uploaded = []
    for path in L5_PDFS:
        response = await _upload(async_client, candidate["id"], path.read_bytes(), path.name)
        assert response.status_code == 201, response.text
        uploaded.append(response.json())

    # The same file again is a new document with a new key, not an overwrite.
    again = await _upload(async_client, candidate["id"], L5_PDFS[0].read_bytes(), L5_PDFS[0].name)
    assert again.status_code == 201
    uploaded.append(again.json())
    assert len({doc["id"] for doc in uploaded}) == len(L5_PDFS) + 1
    assert len(_stored_files(tmp_path / "storage")) == len(L5_PDFS) + 1

    listing = await async_client.get(f"{CANDIDATES_URL}/{candidate['id']}/cv")
    assert listing.status_code == 200
    assert [doc["id"] for doc in listing.json()] == [doc["id"] for doc in reversed(uploaded)]
    assert {doc["status"] for doc in listing.json()} == {"queued"}

    other = await _create_candidate(async_client)
    assert (await async_client.get(f"{CANDIDATES_URL}/{other['id']}/cv")).json() == []


@pytest.mark.asyncio
async def test_upload_rejects_non_pdf_content(
    async_client: AsyncClient,
    committed_db: Session,
    tmp_path: Path,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
) -> None:
    """The content decides, whatever the extension or declared type says."""
    login_as(create_user("recruiter"))
    candidate = await _create_candidate(async_client)

    not_pdfs = [
        b"",
        b"Just a text file renamed to .pdf",
        b"PK\x03\x04 a docx is a zip archive",
        b"\x89PNG\r\n\x1a\n" + b"\x00" * 64,
        b"<html><script>alert(1)</script></html>",
        b"junk before the header %PDF-1.4\n%%EOF\n",
        PDF_BYTES[: len(PDF_BYTES) // 2],  # truncated: header but no end-of-file marker
    ]
    for data in not_pdfs:
        response = await _upload(async_client, candidate["id"], data)
        assert response.status_code == 415, data[:20]
        assert response.json()["detail"] == "Only PDF files are accepted."

    # A real PDF is accepted even with a misleading name and declared type.
    disguised = await _upload(async_client, candidate["id"], PDF_BYTES, "notes.txt", "text/plain")
    assert disguised.status_code == 201
    assert disguised.json()["content_type"] == "application/pdf"

    assert (await async_client.post(f"{CANDIDATES_URL}/{candidate['id']}/cv")).status_code == 422

    # Nothing rejected was stored or recorded.
    assert committed_db.query(CvDocument).count() == 1
    assert len(_stored_files(tmp_path / "storage")) == 1


@pytest.mark.asyncio
async def test_upload_size_limit(
    async_client: AsyncClient,
    committed_db: Session,
    tmp_path: Path,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
) -> None:
    """A file of exactly 10 MB is accepted; one byte more is rejected and not stored."""
    assert settings.MAX_CV_SIZE_BYTES == 10 * 1024 * 1024
    login_as(create_user("recruiter"))
    candidate = await _create_candidate(async_client)

    too_big = await _upload(
        async_client, candidate["id"], _padded_pdf(settings.MAX_CV_SIZE_BYTES + 1)
    )
    assert too_big.status_code == 413
    assert "10 MB" in too_big.json()["detail"]
    assert committed_db.query(CvDocument).count() == 0
    assert _stored_files(tmp_path / "storage") == []

    at_limit = await _upload(async_client, candidate["id"], _padded_pdf(settings.MAX_CV_SIZE_BYTES))
    assert at_limit.status_code == 201
    assert at_limit.json()["size_bytes"] == settings.MAX_CV_SIZE_BYTES


@pytest.mark.asyncio
async def test_upload_filename_is_sanitised(
    async_client: AsyncClient,
    committed_db: Session,
    tmp_path: Path,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
) -> None:
    """A hostile filename is reduced to a bare name and never influences where the file goes."""
    login_as(create_user("recruiter"))
    candidate = await _create_candidate(async_client)

    cases = {
        "../../../etc/passwd": "passwd",
        "..\\..\\windows\\evil.pdf": "evil.pdf",
        "/abs/path/cv.pdf": "cv.pdf",
        "x" * 300 + ".pdf": "x" * 255,
        "   ": "cv.pdf",
    }
    for sent, expected in cases.items():
        response = await _upload(async_client, candidate["id"], PDF_BYTES, sent)
        assert response.status_code == 201, sent
        assert response.json()["original_filename"] == expected

    storage_root = (tmp_path / "storage").resolve()
    stored = _stored_files(storage_root)
    assert len(stored) == len(cases)
    for path in stored:
        assert path.resolve().parent.parent.parent == storage_root
        assert len(path.stem) == 64 and path.suffix == ".pdf"
    assert committed_db.query(CvDocument).count() == len(cases)


@pytest.mark.asyncio
async def test_status_and_download(
    async_client: AsyncClient,
    committed_db: Session,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
) -> None:
    """The status endpoint follows the record, and the download returns the original bytes."""
    recruiter = create_user("recruiter")
    login_as(recruiter)
    candidate = await _create_candidate(async_client)
    document = (
        await _upload(async_client, candidate["id"], filename="Louise Vincent CV.pdf")
    ).json()
    document_url = f"{CANDIDATES_URL}/{candidate['id']}/cv/{document['id']}"

    status_response = await async_client.get(document_url)
    assert status_response.status_code == 200
    assert status_response.json() == document

    # The status endpoint reports whatever the processing pipeline writes later.
    committed_db.query(CvDocument).filter(CvDocument.id == uuid.UUID(document["id"])).update(
        {"status": "parsed"}
    )
    committed_db.commit()
    assert (await async_client.get(document_url)).json()["status"] == "parsed"

    download = await async_client.get(f"{document_url}/download")
    assert download.status_code == 200
    assert download.content == PDF_BYTES
    assert download.headers["content-type"] == "application/pdf"
    assert download.headers["content-disposition"] == (
        "attachment; filename*=UTF-8''Louise%20Vincent%20CV.pdf"
    )
    assert download.headers["x-content-type-options"] == "nosniff"
    assert download.headers["cache-control"] == "private, no-store"

    events = _cv_events(committed_db, document["id"])
    assert [e.action for e in events] == ["upload_cv", "download_cv"]
    assert events[1].user_id == recruiter.id
    assert events[1].details == {"candidate_id": candidate["id"]}

    # Unknown documents, and a real document under the wrong candidate, are 404.
    other = await _create_candidate(async_client)
    for url in (
        f"{CANDIDATES_URL}/{candidate['id']}/cv/{uuid.uuid4()}",
        f"{CANDIDATES_URL}/{other['id']}/cv/{document['id']}",
        f"{CANDIDATES_URL}/{uuid.uuid4()}/cv/{document['id']}",
    ):
        assert (await async_client.get(url)).status_code == 404
        assert (await async_client.get(f"{url}/download")).status_code == 404
    assert (await async_client.get(f"{CANDIDATES_URL}/{uuid.uuid4()}/cv")).status_code == 404
    assert (await _upload(async_client, str(uuid.uuid4()))).status_code == 404
    assert (await async_client.get(f"{document_url[:-4]}nope")).status_code == 422


@pytest.mark.asyncio
async def test_download_when_file_is_missing(
    async_client: AsyncClient,
    cv_storage: LocalDiskStorage,
    committed_db: Session,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
) -> None:
    """A record whose file has gone is a 404 that does not reveal the storage key."""
    login_as(create_user("admin"))
    candidate = await _create_candidate(async_client)
    document = (await _upload(async_client, candidate["id"])).json()
    row = committed_db.get(CvDocument, uuid.UUID(document["id"]))
    assert row is not None
    cv_storage.delete(row.storage_key)

    response = await async_client.get(
        f"{CANDIDATES_URL}/{candidate['id']}/cv/{document['id']}/download"
    )
    assert response.status_code == 404
    assert row.storage_key not in response.text
    assert [e.action for e in _cv_events(committed_db, document["id"])] == ["upload_cv"]


@pytest.mark.asyncio
async def test_cv_endpoints_require_authentication(
    async_client: AsyncClient, tmp_path: Path
) -> None:
    """Every CV endpoint rejects anonymous callers, and nothing is stored."""
    base = f"{CANDIDATES_URL}/{uuid.uuid4()}/cv"
    responses = [
        await _upload(async_client, str(uuid.uuid4())),
        await async_client.get(base),
        await async_client.get(f"{base}/{uuid.uuid4()}"),
        await async_client.get(f"{base}/{uuid.uuid4()}/download"),
    ]
    assert [r.status_code for r in responses] == [401] * len(responses)
    assert _stored_files(tmp_path / "storage") == []


@pytest.mark.asyncio
async def test_viewer_can_read_but_not_upload(
    async_client: AsyncClient,
    tmp_path: Path,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
) -> None:
    """A viewer gains read-only CV access when the candidate enters the shortlist."""
    recruiter = create_user("recruiter")
    viewer = create_user("viewer", org_id=recruiter.org_id)
    login_as(recruiter)
    candidate = await _create_candidate(async_client)
    document = (await _upload(async_client, candidate["id"])).json()
    base = f"{CANDIDATES_URL}/{candidate['id']}/cv"

    login_as(viewer)
    assert (await _upload(async_client, candidate["id"])).status_code == 403
    assert len(_stored_files(tmp_path / "storage")) == 1
    assert (await async_client.get(base)).status_code == 404
    assert (await async_client.get(f"{base}/{document['id']}")).status_code == 404
    assert (await async_client.get(f"{base}/{document['id']}/download")).status_code == 404

    login_as(recruiter)
    job = await async_client.post(
        "/api/v1/jobs", json={"title": "Engineer", "description": "Python"}
    )
    assert job.status_code == 201
    job_id = job.json()["id"]
    application = await async_client.post(
        "/api/v1/applications", json={"job_id": job_id, "candidate_id": candidate["id"]}
    )
    assert application.status_code == 201
    stages = (await async_client.get(f"/api/v1/jobs/{job_id}/stages")).json()
    stage_id = next(stage["id"] for stage in stages if stage["stage_type"] == "screening")
    moved = await async_client.post(
        f"/api/v1/applications/{application.json()['id']}/stage", json={"stage_id": stage_id}
    )
    assert moved.status_code == 200

    login_as(viewer)
    assert [doc["id"] for doc in (await async_client.get(base)).json()] == [document["id"]]
    assert (await async_client.get(f"{base}/{document['id']}")).json() == document
    download = await async_client.get(f"{base}/{document['id']}/download")
    assert download.status_code == 200
    assert download.content == PDF_BYTES


@pytest.mark.asyncio
async def test_files_are_not_served_from_a_public_path(
    async_client: AsyncClient,
    committed_db: Session,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
) -> None:
    """The app mounts no static directory, and a storage key is not a URL."""
    assert not [route for route in app.routes if isinstance(route, Mount)]

    login_as(create_user("admin"))
    candidate = await _create_candidate(async_client)
    document = (await _upload(async_client, candidate["id"])).json()
    row = committed_db.get(CvDocument, uuid.UUID(document["id"]))
    assert row is not None
    filename = row.storage_key.rsplit("/", 1)[-1]

    # Guessable locations for the file, tried with a valid session.
    for prefix in ("", "/storage", "/static", "/uploads", "/files", "/media", "/api/v1"):
        for path in (row.storage_key, filename):
            response = await async_client.get(f"{prefix}/{path}")
            assert response.status_code == 404, f"{prefix}/{path}"
            assert response.content != PDF_BYTES


@pytest.mark.asyncio
async def test_candidate_file_cleanup_retries_only_remaining_files(
    async_client: AsyncClient,
    committed_db: Session,
    cv_storage: LocalDiskStorage,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    tmp_path: Path,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
) -> None:
    """The worker keeps retrying unfinished files and recovers when storage returns."""
    login_as(create_user("admin"))
    candidate = await _create_candidate(async_client)
    kept = await _create_candidate(async_client)
    for path in L5_PDFS[:2]:
        assert (await _upload(async_client, candidate["id"], path.read_bytes())).status_code == 201
    kept_document = (await _upload(async_client, kept["id"], L5_PDFS[2].read_bytes())).json()
    old_key = "legacy/private-cv.pdf"
    candidate_row = committed_db.get(Candidate, uuid.UUID(candidate["id"]))
    assert candidate_row is not None
    candidate_row.cv_file_path = old_key
    committed_db.commit()
    cv_storage.save(old_key, PDF_BYTES)
    assert len(_stored_files(tmp_path / "storage")) == 4

    delete_file = cv_storage.delete
    attempted = []
    storage_down = True

    def fail_legacy_file(key: str) -> None:
        attempted.append(key)
        if storage_down and key == old_key:
            raise OSError(f"Could not delete {key}")
        delete_file(key)

    monkeypatch.setattr(cv_storage, "delete", fail_legacy_file)
    candidate_url = f"{CANDIDATES_URL}/{candidate['id']}"
    response = await async_client.delete(candidate_url)
    assert response.status_code == 202
    status_url = response.headers["Location"]
    receipt_id = uuid.UUID(response.json()["id"])
    (row,) = committed_db.query(CvDocument).all()
    assert str(row.id) == kept_document["id"]

    ctx = {"sessions": sessionmaker(bind=committed_db.get_bind()), "storage": cv_storage}
    job = next(job for job in WorkerSettings.cron_jobs if job.job_id == "purge_candidate_files")
    assert job.coroutine is purge_candidate_files
    started = datetime.now(UTC)
    assert await job.coroutine(ctx) == 1
    assert cv_storage.exists(old_key)
    assert len(_stored_files(tmp_path / "storage")) == 2
    assert len(attempted) == 3 and attempted[-1] == old_key
    status = (await async_client.get(status_url)).json()
    assert status["status"] == "retrying" and status["attempts"] == 1
    next_attempt = datetime.fromisoformat(status["next_attempt_at"])
    assert started <= next_attempt - timedelta(minutes=1) <= datetime.now(UTC)
    assert await purge_candidate_files(ctx) == 0

    for attempts, delay_minutes in enumerate((2, 4, 8, 16, 32, 60, 60), start=2):
        committed_db.expire_all()
        receipt = committed_db.get(CandidateDeletion, receipt_id)
        assert receipt is not None and receipt.storage_keys == [old_key]
        receipt.next_attempt_at = datetime.now(UTC) - timedelta(seconds=1)
        committed_db.commit()
        started = datetime.now(UTC)
        assert await purge_candidate_files(ctx) == 1
        status = (await async_client.get(status_url)).json()
        assert status["status"] == "retrying" and status["attempts"] == attempts
        next_attempt = datetime.fromisoformat(status["next_attempt_at"])
        assert started <= next_attempt - timedelta(minutes=delay_minutes) <= datetime.now(UTC)
    assert attempted[2:] == [old_key] * 8
    assert await purge_candidate_files(ctx) == 0
    assert [message for message in caplog.messages if f"deletion={receipt_id}" in message] == [
        f"File cleanup failed for deletion={receipt_id} attempt={attempt} error_type=OSError"
        for attempt in range(1, 9)
    ]
    assert old_key not in caplog.text

    storage_down = False
    committed_db.expire_all()
    receipt = committed_db.get(CandidateDeletion, receipt_id)
    assert receipt is not None
    receipt.next_attempt_at = datetime.now(UTC) - timedelta(seconds=1)
    committed_db.commit()
    assert await purge_candidate_files(ctx) == 1
    completed = await async_client.get(status_url)
    assert completed.json() == {
        "id": str(receipt_id),
        "status": "completed",
        "attempts": 9,
        "next_attempt_at": None,
    }
    assert all(old_key not in message.text for message in (response, completed))
    assert (await async_client.delete(candidate_url)).status_code == 404
    (stored,) = _stored_files(tmp_path / "storage")
    assert stored.read_bytes() == L5_PDFS[2].read_bytes()

    event = committed_db.query(AuditEvent).filter(AuditEvent.action == "delete_candidate").one()
    assert str(event.target_id) == candidate["id"]
    assert event.details == {"applications_deleted": 0, "cv_files_scheduled": 3}


def test_local_disk_storage(tmp_path: Path) -> None:
    """The local-disk backend round-trips data and refuses keys that leave its root."""
    storage = LocalDiskStorage(tmp_path / "root")
    outside = tmp_path / "outside.txt"
    outside.write_bytes(b"secret")

    storage.save("cvs/a/b.pdf", b"data")
    assert storage.exists("cvs/a/b.pdf")
    assert storage.read("cvs/a/b.pdf") == b"data"
    storage.delete("cvs/a/b.pdf")
    storage.delete("cvs/a/b.pdf")  # deleting twice is fine
    assert not storage.exists("cvs/a/b.pdf")
    with pytest.raises(StorageError):
        storage.read("cvs/a/b.pdf")

    for key in ("", ".", "../outside.txt", "cvs/../../outside.txt", str(outside)):
        for operation in (storage.read, storage.exists, storage.delete):
            with pytest.raises(StorageError):
                operation(key)
        with pytest.raises(StorageError):
            storage.save(key, b"overwritten")
    assert outside.read_bytes() == b"secret"


def test_storage_keys_are_random() -> None:
    """Keys are unguessable and unique per call."""
    org_id = uuid.uuid4()
    keys = {new_cv_storage_key(org_id) for _ in range(100)}
    assert len(keys) == 100
    for key in keys:
        prefix, name = key.rsplit("/", 1)
        assert prefix == f"cvs/{org_id}"
        assert len(name) == 64 + len(".pdf")
