"""Store the admin's purge setting and the scheduled retention reports.

Revision ID: 017_retention_purge
Revises: 016_candidate_retention
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "017_retention_purge"
down_revision: str | None = "016_candidate_retention"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "organizations",
        sa.Column("auto_purge_enabled", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.create_table(
        "retention_purge_reports",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "org_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("organizations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("run_date", sa.Date(), nullable=False),
        sa.Column("cutoff_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("dry_run", sa.Boolean(), nullable=False),
        sa.Column("items", postgresql.JSONB(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.clock_timestamp(),
            nullable=False,
        ),
        sa.UniqueConstraint("org_id", "run_date", name="uq_retention_purge_reports_org_run_date"),
    )


def downgrade() -> None:
    op.drop_table("retention_purge_reports")
    op.drop_column("organizations", "auto_purge_enabled")
