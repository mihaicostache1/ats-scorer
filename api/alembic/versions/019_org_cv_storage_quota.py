"""Allow an organization-specific override of the CV storage quota.

Revision ID: 019_org_cv_storage_quota
Revises: 018_merge_audit_rescoring
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "019_org_cv_storage_quota"
down_revision: str | None = "018_merge_audit_rescoring"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("organizations", sa.Column("cv_storage_quota_bytes", sa.BigInteger()))
    op.create_check_constraint(
        "cv_storage_quota_nonnegative", "organizations", "cv_storage_quota_bytes >= 0"
    )


def downgrade() -> None:
    op.drop_constraint("cv_storage_quota_nonnegative", "organizations", type_="check")
    op.drop_column("organizations", "cv_storage_quota_bytes")
