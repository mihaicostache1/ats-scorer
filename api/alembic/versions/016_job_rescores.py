"""Store pending background rescoring work.

Revision ID: 016_job_rescores
Revises: 015_resume_candidate_deletions
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "016_job_rescores"
down_revision: str | None = "015_resume_candidate_deletions"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "job_rescores",
        sa.Column(
            "job_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("jobs.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("request_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("model_version", sa.String(50), nullable=False),
        sa.Column("run_after", sa.DateTime(timezone=True)),
        sa.Column("wait_for_embeddings_until", sa.DateTime(timezone=True), nullable=False),
        sa.Column("lease_until", sa.DateTime(timezone=True)),
        sa.Column("attempts", sa.Integer(), server_default="0", nullable=False),
    )
    op.create_index(
        "ix_job_rescores_due",
        "job_rescores",
        ["model_version", "run_after"],
        postgresql_where=sa.text("run_after IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_table("job_rescores")
