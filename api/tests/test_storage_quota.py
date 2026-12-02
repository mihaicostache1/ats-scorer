"""Per-organization CV quota integration tests."""

import asyncio
import uuid
from collections.abc import Callable

import pytest
from httpx import AsyncClient, Response
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import settings
from app.models.candidate import Candidate
from app.models.cv_document import CvDocument
from app.models.organization import Organization
from app.models.user import User
from app.services.candidate_deletion import purge_candidate_files
from app.services.storage import LocalDiskStorage

CANDIDATES = "/api/v1/candidates"
PDF = b"%PDF-1.4\n%%EOF\n"


def _candidate(db: Session, user: User, *, legacy_key: str | None = None) -> str:
    candidate = Candidate(
        org_id=user.org_id,
        full_name="Test Candidate",
        email=f"candidate-{uuid.uuid4().hex}@example.com",
        cv_file_path=legacy_key,
    )
    db.add(candidate)
    db.commit()
    return str(candidate.id)


async def _upload(client: AsyncClient, candidate_id: str) -> Response:
    return await client.post(
        f"{CANDIDATES}/{candidate_id}/cv", files={"file": ("cv.pdf", PDF, "application/pdf")}
    )


async def test_quota_is_shared_by_the_organization_and_released_after_file_cleanup(
    async_client: AsyncClient,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
    committed_db: Session,
    cv_storage: LocalDiskStorage,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(settings, "ORG_CV_STORAGE_QUOTA_BYTES", 2 * len(PDF))
    admin = create_user()
    recruiter = create_user("recruiter", org_id=admin.org_id)
    outsider = create_user()
    org = committed_db.get(Organization, admin.org_id)
    assert org is not None
    org.cv_storage_quota_bytes = len(PDF)
    first, second = _candidate(committed_db, admin), _candidate(committed_db, recruiter)
    other = _candidate(committed_db, outsider)

    login_as(admin)
    assert (await _upload(async_client, first)).status_code == 201
    login_as(recruiter)
    blocked = await _upload(async_client, second)
    assert blocked.status_code == 413 and "quota" in blocked.json()["detail"]
    login_as(outsider)
    assert (await _upload(async_client, other)).status_code == 201
    assert (await _upload(async_client, other)).status_code == 201
    assert (await _upload(async_client, other)).status_code == 413

    login_as(admin)
    assert (await async_client.delete(f"{CANDIDATES}/{first}")).status_code == 202
    assert (await _upload(async_client, second)).status_code == 413
    assert (
        await purge_candidate_files(
            {
                "sessions": sessionmaker(bind=committed_db.get_bind()),
                "storage": cv_storage,
            }
        )
        == 1
    )
    assert (await _upload(async_client, second)).status_code == 201
    assert (
        len(committed_db.scalars(select(CvDocument).where(CvDocument.org_id == admin.org_id)).all())
        == 1
    )


async def test_concurrent_uploads_on_different_candidates_cannot_overrun_one_quota(
    async_client: AsyncClient,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
    committed_db: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(settings, "ORG_CV_STORAGE_QUOTA_BYTES", len(PDF))
    admin = create_user()
    first, second = _candidate(committed_db, admin), _candidate(committed_db, admin)
    login_as(admin)

    results = await asyncio.gather(_upload(async_client, first), _upload(async_client, second))

    assert sorted(response.status_code for response in results) == [201, 413]
    assert committed_db.scalars(select(CvDocument.size_bytes)).all() == [len(PDF)]


async def test_legacy_cv_counts_until_cleanup_finishes(
    async_client: AsyncClient,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
    committed_db: Session,
    cv_storage: LocalDiskStorage,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(settings, "ORG_CV_STORAGE_QUOTA_BYTES", len(PDF))
    admin = create_user()
    key = "legacy/older.pdf"
    cv_storage.save(key, PDF)
    legacy = _candidate(committed_db, admin, legacy_key=key)
    candidate = _candidate(committed_db, admin)
    login_as(admin)
    assert (await _upload(async_client, candidate)).status_code == 413
    assert (await async_client.delete(f"{CANDIDATES}/{legacy}")).status_code == 202
    assert (await _upload(async_client, candidate)).status_code == 413
    assert (
        await purge_candidate_files(
            {
                "sessions": sessionmaker(bind=committed_db.get_bind()),
                "storage": cv_storage,
            }
        )
        == 1
    )
    assert (await _upload(async_client, candidate)).status_code == 201
