"""Merge the retention purge and storage quota histories.

Revision ID: 020_merge_purge_quota
Revises: 019_merge_purge_rescoring, 019_org_cv_storage_quota

017_append_only_audit grants the runtime role table by table, and retention_purge_reports
(017_retention_purge) comes from the other branch, so it is granted here.
"""

from alembic import op

revision: str = "020_merge_purge_quota"
down_revision: tuple[str, str] = ("019_merge_purge_rescoring", "019_org_cv_storage_quota")
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON retention_purge_reports TO ats_app")


def downgrade() -> None:
    op.execute("REVOKE SELECT, INSERT, UPDATE, DELETE ON retention_purge_reports FROM ats_app")
