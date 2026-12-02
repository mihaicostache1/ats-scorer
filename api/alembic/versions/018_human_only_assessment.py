"""Record human-only assessment requests on applications.

Revision ID: 018_human_only_assessment
Revises: 017_retention_purge
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "018_human_only_assessment"
down_revision: str | None = "017_retention_purge"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "applications",
        sa.Column(
            "human_only_assessment",
            sa.Boolean(),
            server_default=sa.false(),
            nullable=False,
        ),
    )
    op.add_column(
        "applications", sa.Column("human_only_recorded_by", postgresql.UUID(as_uuid=True))
    )
    op.add_column("applications", sa.Column("human_only_recorded_at", sa.DateTime(timezone=True)))
    op.create_foreign_key(
        "fk_applications_human_only_recorded_by_users",
        "applications",
        "users",
        ["human_only_recorded_by"],
        ["id"],
        ondelete="SET NULL",
    )


def downgrade() -> None:
    op.drop_constraint(
        "fk_applications_human_only_recorded_by_users", "applications", type_="foreignkey"
    )
    op.drop_column("applications", "human_only_recorded_at")
    op.drop_column("applications", "human_only_recorded_by")
    op.drop_column("applications", "human_only_assessment")
