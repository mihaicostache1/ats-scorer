"""Resume file cleanup for receipts that exhausted the previous retry limit.

Revision ID: 015_resume_candidate_deletions
Revises: 014_candidate_deletions
"""

from collections.abc import Sequence

from alembic import op

revision: str = "015_resume_candidate_deletions"
down_revision: str | None = "014_candidate_deletions"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("""
        UPDATE candidate_deletions
        SET status = 'retrying', next_attempt_at = now()
        WHERE status = 'failed' AND next_attempt_at IS NULL
    """)


def downgrade() -> None:
    # Keep rescheduled receipts available to the previous worker.
    pass
