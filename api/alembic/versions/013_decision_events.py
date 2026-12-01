"""Store decision snapshots and free-text stage notes.

Revision ID: 013_decision_events
Revises: 012_application_scores
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "013_decision_events"
down_revision: str | None = "012_application_scores"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("application_stage_history", sa.Column("note", sa.Text()))
    op.create_table(
        "decision_events",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("org_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("application_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("job_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("from_stage_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("to_stage_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column(
            "actor_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
        ),
        sa.Column("reason_code", sa.String(50)),
        sa.Column("score", sa.Numeric(5, 2)),
        sa.Column("rank", sa.Integer()),
        sa.Column("model_version", sa.String(50)),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["org_id", "application_id"],
            ["applications.org_id", "applications.id"],
            name="fk_decision_events_org_application",
            ondelete="CASCADE",
        ),
    )
    op.create_index(
        "ix_decision_events_org_occurred_at", "decision_events", ["org_id", "occurred_at", "id"]
    )


def downgrade() -> None:
    op.drop_table("decision_events")
    op.drop_column("application_stage_history", "note")
