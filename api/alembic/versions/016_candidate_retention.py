"""Record application closure and organization candidate retention.

Revision ID: 016_candidate_retention
Revises: 015_resume_candidate_deletions
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "016_candidate_retention"
down_revision: str | None = "015_resume_candidate_deletions"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "organizations",
        sa.Column("retention_months", sa.Integer(), server_default="6", nullable=False),
    )
    op.create_check_constraint(
        "ck_organizations_retention_months", "organizations", "retention_months BETWEEN 0 AND 1200"
    )
    op.add_column("applications", sa.Column("closed_at", sa.DateTime(timezone=True)))
    op.execute("""
        UPDATE applications AS application
        SET closed_at = COALESCE((
            SELECT max(history.moved_at)
            FROM application_stage_history AS history
            JOIN pipeline_stages AS stage ON stage.id = history.to_stage_id
            WHERE history.org_id = application.org_id
              AND history.application_id = application.id
              AND stage.org_id = application.org_id
              AND stage.stage_type = application.status
        ), application.updated_at)
        WHERE application.status IN ('hired', 'rejected', 'withdrawn')
    """)
    op.create_table(
        "candidate_retention_extensions",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "org_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("organizations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "candidate_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("candidates.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("retain_until", sa.DateTime(timezone=True), nullable=False),
        sa.Column("basis", sa.Text(), nullable=False),
        sa.Column(
            "created_by",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.clock_timestamp(),
            nullable=False,
        ),
    )
    op.create_index(
        "ix_candidate_retention_extensions_candidate",
        "candidate_retention_extensions",
        ["org_id", "candidate_id"],
    )


def downgrade() -> None:
    op.drop_table("candidate_retention_extensions")
    op.drop_column("applications", "closed_at")
    op.drop_constraint("ck_organizations_retention_months", "organizations", type_="check")
    op.drop_column("organizations", "retention_months")
