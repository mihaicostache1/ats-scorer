"""Merge the audit and rescoring branches and grant runtime queue access.

Revision ID: 018_merge_audit_rescoring
Revises: 017_append_only_audit, 017_merge_retention_rescores
"""

from alembic import op

revision: str = "018_merge_audit_rescoring"
down_revision: tuple[str, str] = ("017_append_only_audit", "017_merge_retention_rescores")
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON job_rescores TO ats_app")


def downgrade() -> None:
    op.execute("REVOKE SELECT, INSERT, UPDATE, DELETE ON job_rescores FROM ats_app")
