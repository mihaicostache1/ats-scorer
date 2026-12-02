"""Enforce per-organization CV storage capacity inside the upload transaction."""

import uuid

from fastapi import HTTPException
from sqlalchemy import exists, func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.candidate import Candidate
from app.models.candidate_deletion import CandidateDeletion
from app.models.cv_document import CvDocument
from app.models.organization import Organization
from app.services.storage import Storage


def lock_storage_organization(db: Session, org_id: uuid.UUID) -> Organization:
    """Serialize concurrent uploads in one organization through file save and commit."""
    organization = db.scalar(
        select(Organization).where(Organization.id == org_id).with_for_update(key_share=True)
    )
    if organization is None:
        raise HTTPException(404, "Organization was not found.")
    return organization


def require_upload_capacity(
    db: Session, organization: Organization, storage: Storage, upload_bytes: int
) -> None:
    quota = organization.cv_storage_quota_bytes
    if quota is None:
        quota = settings.ORG_CV_STORAGE_QUOTA_BYTES

    org_id = organization.id
    existing = select(func.coalesce(func.sum(CvDocument.size_bytes), 0)).where(
        CvDocument.org_id == org_id
    )
    other_keys = (
        select(Candidate.cv_file_path.label("key"))
        .where(Candidate.org_id == org_id, Candidate.cv_file_path.is_not(None))
        .union(
            select(func.jsonb_array_elements_text(CandidateDeletion.storage_keys)).where(
                CandidateDeletion.org_id == org_id
            )
        )
        .subquery()
    )
    extra = select(func.array_agg(other_keys.c.key)).where(
        ~exists().where(CvDocument.org_id == org_id, CvDocument.storage_key == other_keys.c.key)
    )
    # One snapshot prevents a concurrent deletion from disappearing between both reads.
    tracked, untracked_keys = db.execute(
        select(existing.scalar_subquery(), extra.scalar_subquery())
    ).one()
    used = tracked + sum(storage.size(key) for key in untracked_keys or ())
    if used + upload_bytes > quota:
        raise HTTPException(413, "The organization's CV storage quota has been reached.")
