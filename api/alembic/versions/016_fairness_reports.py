"""Store imported L-24 fairness reports per organization.

Revision ID: 016_fairness_reports
Revises: 015_resume_candidate_deletions
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "016_fairness_reports"
down_revision: str | None = "015_resume_candidate_deletions"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "fairness_reports",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "org_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("organizations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("report", postgresql.JSONB(), nullable=False),
        sa.Column("model_version", sa.Text(), nullable=False),
        sa.Column("report_date", sa.Date(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("source_sha256", sa.String(64), nullable=False),
        sa.UniqueConstraint("org_id", "source_sha256", name="uq_fairness_reports_org_source"),
    )
    op.create_index(
        "ix_fairness_reports_org_latest",
        "fairness_reports",
        ["org_id", "report_date", "created_at", "id"],
    )


def downgrade() -> None:
    op.drop_table("fairness_reports")
